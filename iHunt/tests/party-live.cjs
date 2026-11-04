// Runs against the configured project using only public credentials and fresh guests.
// No service-role key is used. Apply the migration before running this test.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createClient } = require("@supabase/supabase-js");

for (const file of [".env", ".env.local"]) {
  if (fs.existsSync(file)) process.loadEnvFile(file);
}
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
assert.ok(
  url && key,
  "Set the Supabase URL and publishable key in .env.local first.",
);
const guests = [];
const rooms = [];
const channels = [];

async function guest() {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInAnonymously();
  if (error) throw error;
  guests.push(client);
  return { client, id: data.user.id };
}
async function rpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}
async function denied(client, name, args) {
  const { error } = await client.rpc(name, args);
  assert.ok(error, `${name} should reject this action`);
}
async function snapshot(client, id) {
  return rpc(client, "party_snapshot", { p_room_id: id });
}

(async () => {
  const a = await guest();
  // Fail before creating other guests if the migration hasn't been installed.
  assert.equal(await rpc(a.client, "party_current"), null);
  const b = await guest();
  const outsider = await guest();
  const roomId = await rpc(a.client, "party_create", {
    p_mode: "album",
    p_name: "Test Host",
  });
  rooms.push(roomId);
  const initial = await snapshot(a.client, roomId);
  assert.match(initial.code, /^[A-F0-9]{6}$/);
  assert.equal(initial.members.length, 1);
  assert.equal(initial.host_id, a.id);
  await denied(a.client, "party_create", {
    p_mode: "live",
    p_name: "Duplicate",
  });
  await denied(outsider.client, "party_snapshot", { p_room_id: roomId });
  const invisible = await outsider.client
    .from("party_rooms")
    .select("*")
    .eq("id", roomId);
  assert.ifError(invisible.error);
  assert.deepEqual(invisible.data, [], "RLS must hide other people's rooms");
  const directWrite = await b.client
    .from("party_rooms")
    .update({ timer: 15 })
    .eq("id", roomId);
  assert.ok(directWrite.error, "Direct writes must be rejected");
  await denied(b.client, "party_join", {
    p_code: "INVALID",
    p_name: "Test Guest",
  });
  await denied(b.client, "party_join", { p_code: initial.code, p_name: " " });

  // Subscribe before joining to confirm that both clients see membership changes.
  let gotUpdate;
  const updated = new Promise((resolve) => {
    gotUpdate = resolve;
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Realtime subscription timed out")),
      15000,
    );
    const channel = a.client
      .channel(`test:${roomId}`, {
        config: { broadcast: { replication_ready: true } },
      })
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "party_rooms",
          filter: `id=eq.${roomId}`,
        },
        () => gotUpdate(),
      )
      .on("system", {}, (payload) => {
        if (payload.status === "ok") {
          clearTimeout(timeout);
          resolve();
        }
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR") {
          clearTimeout(timeout);
          reject(new Error("Realtime channel error"));
        }
      });
    channels.push([a.client, channel]);
  });
  assert.equal(
    await rpc(b.client, "party_join", {
      p_code: initial.code.toLowerCase(),
      p_name: "Test Guest",
    }),
    roomId,
  );
  let realtimeTimeout;
  try {
    await Promise.race([
      updated,
      new Promise((_, reject) => {
        realtimeTimeout = setTimeout(
          () => reject(new Error("Realtime membership event missing")),
          15000,
        );
      }),
    ]);
  } finally {
    clearTimeout(realtimeTimeout);
  }
  assert.equal((await snapshot(a.client, roomId)).members.length, 2);
  assert.equal((await snapshot(b.client, roomId)).members.length, 2);
  assert.equal(
    await rpc(b.client, "party_join", {
      p_code: initial.code,
      p_name: "Test Guest",
    }),
    roomId,
    "Join must be idempotent",
  );
  await denied(b.client, "party_settings", {
    p_room_id: roomId,
    p_timer: 15,
    p_lives: 1,
    p_rounds: 3,
  });
  await rpc(a.client, "party_settings", {
    p_room_id: roomId,
    p_timer: 15,
    p_lives: 1,
    p_rounds: 3,
  });
  assert.equal((await snapshot(b.client, roomId)).timer, 15);
  await rpc(b.client, "party_ready", {
    p_room_id: roomId,
    p_ready: true,
    p_name: "Renamed Guest",
  });
  const renamed = (await snapshot(a.client, roomId)).members.find(
    (m) => m.user_id === b.id,
  );
  assert.equal(renamed.display_name, "Renamed Guest");
  assert.equal(renamed.ready, true);
  assert.equal(
    (await rpc(b.client, "party_current")).id,
    roomId,
    "Guest can recover the active room after refresh",
  );
  await rpc(a.client, "party_leave", { p_room_id: roomId });
  assert.equal(
    (await snapshot(b.client, roomId)).host_id,
    b.id,
    "Host transfers to the remaining player",
  );
  await denied(a.client, "party_snapshot", { p_room_id: roomId });
  await rpc(b.client, "party_leave", { p_room_id: roomId });
  await denied(outsider.client, "party_join", {
    p_code: initial.code,
    p_name: "Late Guest",
  });
  console.log(
    "PASS: distinct guests, create/join, live updates, name/readiness, host settings, RLS, refresh recovery, host transfer, and room closure.",
  );
})()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const [client, channel] of channels)
      await client.removeChannel(channel);
    for (const client of guests) {
      for (const roomId of rooms)
        await client.rpc("party_leave", { p_room_id: roomId });
      client.realtime.disconnect();
      await client.auth.signOut({ scope: "local" });
    }
  });
