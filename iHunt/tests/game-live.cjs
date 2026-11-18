const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { createClient } = require("@supabase/supabase-js");
const jpeg = require("jpeg-js");
for (const file of [".env", ".env.local"])
  if (fs.existsSync(file)) process.loadEnvFile(file);
const clients = [];
let room;
async function guest() {
  const client = createClient(
    process.env.EXPO_PUBLIC_SUPABASE_URL,
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await client.auth.signInAnonymously();
  if (error) throw error;
  clients.push(client);
  return { client, id: data.user.id };
}
async function rpc(client, name, args) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await client
      .rpc(name, args)
      .abortSignal(AbortSignal.timeout(15000));
    if (!error) return data;
    if (
      !/fetch failed|network|abort/i.test(error.message) ||
      name === "party_create" ||
      attempt === 2
    ) {
      throw new Error(`${name}: ${error.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
}
async function media(client, body) {
  const { data, error } = await client.functions.invoke(
    process.env.EXPO_PUBLIC_SUPABASE_MEDIA_FUNCTION || "game-media",
    {
      body,
      timeout: 25000,
    },
  );
  if (error) {
    let detail = error.message;
    if (error.context instanceof Response)
      detail = JSON.stringify(await error.context.json());
    throw new Error("game-media: " + detail);
  }
  return data;
}
async function waitFor(client, predicate, timeout = 45000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    let state = await rpc(client, "party_snapshot", { p_room_id: room });
    if (predicate(state)) return state;
    if (state.match?.status === "active")
      state = await rpc(client, "game_advance", {
        p_room_id: room,
        p_match_id: state.match.id,
        p_round_id: state.match.round.id,
      });
    if (predicate(state)) return state;
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error("Timed out waiting for shared game phase");
}
(async () => {
  const a = await guest(),
    b = await guest();
  room = await rpc(a.client, "party_create", {
    p_mode: "album",
    p_name: "Game Test Host",
  });
  let state = await rpc(a.client, "party_snapshot", { p_room_id: room });
  await rpc(b.client, "party_join", {
    p_code: state.code,
    p_name: "Game Test Guest",
  });
  await rpc(a.client, "party_settings", {
    p_room_id: room,
    p_timer: 60,
    p_lives: 1,
    p_rounds: 1,
  });
  await rpc(b.client, "party_ready", {
    p_room_id: room,
    p_ready: true,
    p_name: "Game Test Guest",
  });
  state = await rpc(a.client, "party_snapshot", { p_room_id: room });
  state = await rpc(a.client, "game_start", {
    p_room_id: room,
    p_revision: state.revision,
    p_request_id: randomUUID(),
  });
  assert.equal(
    (await rpc(b.client, "party_snapshot", { p_room_id: room })).match.id,
    state.match.id,
  );
  console.log("PASS: both guests share one countdown and prompt.");
  state = await waitFor(a.client, (s) => s.match.round.phase === "submission");
  const round = state.match.round.id;
  const photo = jpeg.encode(
    {
      width: 2,
      height: 2,
      data: new Uint8Array([
        255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255,
      ]),
    },
    65,
  ).data;
  async function upload(client) {
    const request = randomUUID();
    const ticket = await rpc(client, "game_reserve_upload", {
      p_round_id: round,
      p_request_id: request,
    });
    const saved = await client.storage
      .from("game-photos")
      .upload(ticket.object_path, photo, {
        contentType: "image/jpeg",
        upsert: false,
      });
    if (saved.error) throw saved.error;
    await media(client, { action: "validate", upload_id: ticket.id });
    return {
      state: await rpc(client, "game_submit", {
        p_round_id: round,
        p_upload_id: ticket.id,
        p_request_id: request,
      }),
      ticket,
    };
  }
  const ownUpload = await upload(a.client);
  const privateState = await rpc(a.client, "party_snapshot", {
    p_room_id: room,
  });
  const entry = privateState.match.round.entries[0].id;
  const hidden = await media(b.client, { action: "urls", entry_ids: [entry] });
  assert.deepEqual(hidden.photos, {});
  const metadata = await b.client.storage
    .from("game-photos")
    .info(ownUpload.ticket.object_path);
  assert.ok(metadata.error, "Opponent cannot read ownership metadata");
  const directDownload = await b.client.storage
    .from("game-photos")
    .download(ownUpload.ticket.object_path);
  assert.ok(
    directDownload.error,
    "Opponent cannot bypass reveal through Storage",
  );
  await upload(b.client);
  state = await waitFor(a.client, (s) => s.match.round.phase === "review");
  const images = await media(b.client, {
    action: "urls",
    entry_ids: state.match.round.entries.map((e) => e.id),
  });
  assert.equal(Object.keys(images.photos).length, 2);
  const download = await fetch(images.photos[entry]);
  assert.equal(download.status, 200);
  assert.ok((await download.arrayBuffer()).byteLength > 0);
  console.log(
    "PASS: real JPEGs upload, validate, remain private until reveal, and download through authorized URLs.",
  );
  const reviewed = await media(b.client, {
    action: "challenge",
    round_id: round,
    entry_id: entry,
  });
  const verdict = reviewed.snapshot.match.round.entries.find((e) => e.id === entry);
  assert.ok(["matches", "does_not_match", "uncertain", "unavailable"].includes(verdict.review_status));
  assert.equal(verdict.rejected, verdict.review_status === "does_not_match");
  state = await waitFor(a.client, (s) => s.match.round.phase === "summary");
  assert.equal(state.match.players.find((p) => p.user_id === a.id).lives, verdict.rejected ? 0 : 1);
  assert.equal(state.match.players.find((p) => p.user_id === b.id).lives, 1);
  // If the photo stays accepted, let both players miss the next round to finish.
  state = await waitFor(b.client, (s) => s.match.status === "finished", 180000);
  assert.deepEqual(state.match.winners, verdict.rejected ? [b.id] : []);
  assert.ok(state.match.media_expires_at);
  if (process.env.IHUNT_VERIFY_CLEANUP === "1") {
    const before = await a.client.storage
      .from("game-photos")
      .info(ownUpload.ticket.object_path);
    assert.ifError(before.error);
    fs.mkdirSync("preview", { recursive: true });
    const quote = (value) => "'" + value.replace(/'/g, "''") + "'";
    fs.writeFileSync(
      "preview/verify-test-cleanup.sql",
      [
        "-- Makes only this disposable test photo due, then invokes the real cleanup worker.",
        "update private.game_cleanup set due_at=clock_timestamp()",
        `where object_path=${quote(ownUpload.ticket.object_path)} and completed_at is null;`,
        "select private.game_invoke_cleanup();",
        "",
      ].join("\n"),
    );
    console.log(
      "CLEANUP CHECK READY: run iHunt/preview/verify-test-cleanup.sql in Supabase SQL Editor. Waiting up to five minutes.",
    );
    const until = Date.now() + 300000;
    let removed = false;
    while (Date.now() < until) {
      const check = await a.client.storage
        .from("game-photos")
        .info(ownUpload.ticket.object_path);
      if (check.error && /not found|not exist/i.test(check.error.message)) {
        const identity = await a.client.auth.getUser();
        assert.ifError(identity.error);
        removed = true;
        break;
      }
      if (check.error && !/fetch failed|network/i.test(check.error.message))
        throw check.error;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    assert.ok(
      removed,
      "Cleanup check timed out; run the generated SQL and retry this check.",
    );
    console.log(
      "PASS: the actual cleanup Edge Function removed a real uploaded test photo from Storage.",
    );
  }
  await rpc(a.client, "game_rematch", {
    p_room_id: room,
    p_match_id: state.match.id,
  });
  const reset = await rpc(b.client, "party_current");
  assert.equal(reset.status, "lobby");
  assert.ok(reset.members.every((m) => !m.ready));
  console.log(
    "PASS: AI verdict controls life loss, the match finishes, and rematch resets the lobby.",
  );
})()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const client of clients) {
      if (room) await client.rpc("party_leave", { p_room_id: room });
      client.realtime.disconnect();
      await client.auth.signOut({ scope: "local" });
    }
  });
