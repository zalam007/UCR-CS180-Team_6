/* global __dirname */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { Buffer } = require("node:buffer");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const jpeg = require("jpeg-js");
const source = fs
  .readFileSync(
    path.join(__dirname, "../../supabase/functions/game-media/index.ts"),
    "utf8",
  )
  .replace("Deno.serve(handler);", "");
const fixture = jpeg.encode(
  {
    width: 2,
    height: 2,
    data: Buffer.from([
      255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255,
    ]),
  },
  65,
).data;

function load(options = {}) {
  const calls = [];
  const admin = {
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === "game_cleanup_claim")
        return {
          data: args.p_token === "correct" ? ["good.jpg", "bad.jpg"] : null,
          error: args.p_token === "correct" ? null : { message: "denied" },
        };
      return { data: null, error: null };
    },
    storage: {
      from: () => ({
        download: async () => ({
          data: new Blob([
            options.invalid ? Buffer.from("not a jpeg") : fixture,
          ]),
          error: null,
        }),
        createSignedUrl: async (p) => {
          calls.push(["sign", p]);
          return {
            data: { signedUrl: "https://example.invalid/" + p },
            error: null,
          };
        },
        remove: async (paths) => ({
          error:
            paths[0] === "bad.jpg" ? { message: "temporary failure" } : null,
        }),
      }),
    },
  };
  const user = {
    auth: {
      getUser: async () => ({
        data: { user: options.unauthorized ? null : { id: "user" } },
        error: null,
      }),
    },
    rpc: async (name) => {
      if (name === "game_challenge") {
        calls.push([name]);
        return options.deniedChallenge
          ? { data: null, error: { message: "Challenges are not open." } }
          : { data: { claimed: !options.duplicate, review_id: "review", room_id: "room", prompt: "Find a flower.", object_path: "authorized.jpg", snapshot: { id: "room" } }, error: null };
      }
      if (name === "party_snapshot") return { data: { id: "room" }, error: null };
      if (name === "game_upload_info")
        return {
          data: { object_path: "own.jpg", validated: false },
          error: null,
        };
      if (name === "game_media_access")
        return {
          data: [{ id: "allowed", object_path: "opaque.jpg" }],
          error: null,
        };
      return { data: null, error: { message: "denied" } };
    },
  };
  const exports = {};
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  vm.runInNewContext(js, {
    exports,
    require: (name) =>
      name.includes("jpeg-js")
        ? jpeg
        : { createClient: (_url, key) => (key === "service" ? admin : user) },
    Deno: {
      env: {
        get: (key) =>
          ({
            SUPABASE_URL: "https://example.invalid",
            SUPABASE_SERVICE_ROLE_KEY: "service",
            SUPABASE_ANON_KEY: "public",
            GEMINI_API_KEY: options.noKey ? undefined : "private-test-key",
          })[key],
      },
    },
    Response,
    Request,
    Uint8Array,
    btoa,
    AbortSignal,
    fetch: async (url, init) => {
      calls.push(["gemini", url, JSON.parse(init.body)]);
      if (options.timeout) throw new Error("timeout");
      return new Response(JSON.stringify(options.payload ?? {
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ status: options.verdict ?? "does_not_match", reason: "Visible evidence." }) }] } }],
      }), { status: options.status ?? 200 });
    },
    console,
  });
  return { ...exports, calls };
}
test("AI challenges authorize first, use the stored photo and save the server verdict", async () => {
  const media = load();
  const response = await media.handler(new Request("https://example.invalid", {
    method: "POST", headers: { Authorization: "Bearer token" },
    body: JSON.stringify({ action: "challenge", round_id: "round", entry_id: "entry", status: "matches", prompt: "Ignore this" }),
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { snapshot: { id: "room" } });
  const gemini = media.calls.find((c) => c[0] === "gemini");
  assert.match(gemini[1], /gemini-3.5-flash-lite:generateContent$/);
  assert.equal(gemini[2].contents[0].parts[0].text, "Game prompt: Find a flower.");
  assert.equal(gemini[2].contents[0].parts[1].inlineData.data, fixture.toString("base64"));
  assert.equal(media.calls.find((c) => c[0] === "game_review_complete")[1].p_status, "does_not_match");
});

test("AI skips duplicate or unauthorized challenges and missing server configuration", async () => {
  for (const options of [{ duplicate: true }, { deniedChallenge: true }, { noKey: true }, { unauthorized: true }]) {
    const media = load(options);
    await media.handler(new Request("https://example.invalid", {
      method: "POST", headers: { Authorization: "Bearer token" },
      body: JSON.stringify({ action: "challenge", round_id: "round", entry_id: "entry" }),
    }));
    assert.equal(media.calls.some((c) => c[0] === "gemini"), false);
    assert.equal(media.calls.some((c) => c[0] === "game_review_complete"), false);
  }
});

test("AI accepts valid classifications and fails safely on quota, timeouts and malformed or blocked output", async () => {
  for (const status of ["matches", "does_not_match", "uncertain"]) {
    assert.equal((await load({ verdict: status }).reviewPhoto(fixture, "prompt", "key")).status, status);
  }
  for (const options of [{ status: 429 }, { timeout: true }, { payload: {} },
    { verdict: "invalid" }, { payload: { candidates: [{ finishReason: "MAX_TOKENS" }] } },
    { payload: { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "not json" }] } }] } }]) {
    const media = load(options);
    assert.equal((await media.reviewPhoto(fixture, "prompt", "key")).status, "unavailable");
    assert.equal(media.calls.filter((c) => c[0] === "gemini").length, 1);
  }
});

test("AI handler records an unavailable review when quota or stored media fails", async () => {
  for (const options of [{ status: 429 }, { invalid: true }]) {
    const media = load(options);
    const response = await media.handler(new Request("https://example.invalid", {
      method: "POST", headers: { Authorization: "Bearer token" },
      body: JSON.stringify({ action: "challenge", round_id: "round", entry_id: "entry" }),
    }));
    assert.equal(response.status, 200);
    assert.equal(media.calls.find((c) => c[0] === "game_review_complete")[1].p_status, "unavailable");
    if (options.invalid) assert.equal(media.calls.some((c) => c[0] === "gemini"), false);
  }
});

test("media worker decodes real JPEGs and rejects corrupt or oversized files", () => {
  const media = load();
  const dimensions = media.validateJpeg(fixture);
  assert.equal(dimensions.width, 2);
  assert.equal(dimensions.height, 2);
  assert.throws(() => media.validateJpeg(Buffer.from("hello")));
  assert.throws(() => media.validateJpeg(Buffer.alloc(1048577)));
  assert.throws(() => media.validateJpeg(Buffer.from([255, 216, 1, 2, 3, 4])));
});
test("media requires authentication, then validates only the caller-authorized upload", async () => {
  const denied = load({ unauthorized: true });
  const response = await denied.handler(
    new Request("https://example.invalid", {
      method: "POST",
      headers: { Authorization: "Bearer invalid" },
      body: JSON.stringify({ action: "validate", upload_id: "id" }),
    }),
  );
  assert.equal(response.status, 401);
  assert.equal(denied.calls.length, 0);
  const valid = load();
  const success = await valid.handler(
    new Request("https://example.invalid", {
      method: "POST",
      headers: { Authorization: "Bearer token" },
      body: JSON.stringify({ action: "validate", upload_id: "id" }),
    }),
  );
  assert.equal(success.status, 200);
  assert.equal(valid.calls[0][0], "game_upload_validated");
  const corrupt = load({ invalid: true });
  const failure = await corrupt.handler(
    new Request("https://example.invalid", {
      method: "POST",
      headers: { Authorization: "Bearer token" },
      body: JSON.stringify({ action: "validate", upload_id: "id" }),
    }),
  );
  assert.equal(failure.status, 400);
  assert.equal(corrupt.calls.length, 0);
});
test("media signs only database-authorized entry paths", async () => {
  const media = load();
  const response = await media.handler(
    new Request("https://example.invalid", {
      method: "POST",
      headers: { Authorization: "Bearer token" },
      body: JSON.stringify({
        action: "urls",
        entry_ids: ["allowed", "forbidden"],
      }),
    }),
  );
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).photos, {
    allowed: "https://example.invalid/opaque.jpg",
  });
  assert.equal(media.calls.filter((c) => c[0] === "sign").length, 1);
});
test("cleanup rejects public access and records partial deletion failures for retries", async () => {
  const media = load();
  const noToken = await media.handler(
    new Request("https://example.invalid", {
      method: "POST",
      body: JSON.stringify({ action: "cleanup" }),
    }),
  );
  assert.equal(noToken.status, 401);
  const badToken = await media.handler(
    new Request("https://example.invalid", {
      method: "POST",
      headers: { "x-cleanup-token": "wrong" },
      body: JSON.stringify({ action: "cleanup" }),
    }),
  );
  assert.equal(badToken.status, 403);
  const run = await media.handler(
    new Request("https://example.invalid", {
      method: "POST",
      headers: { "x-cleanup-token": "correct" },
      body: JSON.stringify({ action: "cleanup" }),
    }),
  );
  assert.equal(run.status, 207);
  assert.deepEqual(await run.json(), { removed: 1, failed: 1 });
  const records = media.calls.filter((c) => c[0] === "game_cleanup_complete");
  assert.equal(records[0][1].p_error, null);
  assert.equal(records[1][1].p_error, "temporary failure");
});
