const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

const loadParty = (supabase) =>
  loadTs("src/infrastructure/party/service.ts", {
    "../supabase/client": { supabase },
  });

function guest(overrides = {}) {
  return loadParty({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signInAnonymously: async () => ({ data: { user: { id: "guest" } } }),
      ...overrides,
    },
  });
}

test("party configuration reports a missing client", () => {
  assert.throws(loadParty(null).partyClient, /Party rooms are not configured/);
});

const { partyError } = loadParty(null);
for (const [name, input, expected] of [
  ["RPC schema code", { message: "PGRST202" }, /database setup is incomplete/],
  [
    "stale game schema",
    { message: "game_start missing from schema cache" },
    /database setup is incomplete/,
  ],
  [
    "missing function",
    { message: "Could not find the function party_join" },
    /database setup is incomplete/,
  ],
  [
    "disabled guest login",
    { message: "Anonymous sign-ins are disabled" },
    /Enable anonymous sign-ins/,
  ],
  ["plain error", new Error("Room closed"), /^Room closed$/],
  ["unknown error", null, /Could not reach the room/],
]) {
  test(`party error explains ${name}`, () =>
    assert.match(partyError(input), expected));
}

test("party RPC sends the arguments and a live abort signal", async () => {
  const args = { p_code: "ABCD" };
  const data = { id: "room" };
  const { partyRpc } = loadParty({
    rpc(name, received) {
      assert.equal(name, "party_snapshot");
      assert.equal(received, args);
      return {
        async abortSignal(signal) {
          assert.ok(signal instanceof AbortSignal);
          assert.equal(signal.aborted, false);
          return { data };
        },
      };
    },
  });
  assert.equal(await partyRpc("party_snapshot", args), data);
});

test("party RPC aborts a stalled request after 15 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { partyRpc } = loadParty({
    rpc: () => ({
      abortSignal: (signal) =>
        new Promise((resolve) => {
          signal.addEventListener(
            "abort",
            () => resolve({ error: new Error("Aborted") }),
            { once: true },
          );
        }),
    }),
  });
  const result = assert.rejects(partyRpc("party_snapshot"), /Aborted/);
  t.mock.timers.tick(14_999);
  let completed = false;
  void result.then(() => {
    completed = true;
  });
  await Promise.resolve();
  assert.equal(completed, false);
  t.mock.timers.tick(1);
  await result;
});

test("party RPC surfaces the server error in friendly language", async () => {
  const { partyRpc } = loadParty({
    rpc: () => ({
      abortSignal: async () => ({ error: { message: "PGRST202" } }),
    }),
  });
  await assert.rejects(partyRpc("party_join"), /database setup is incomplete/);
});

test("concurrent guest callers share exactly one sign-in", async () => {
  let attempts = 0;
  const { ensureGuest } = guest({
    signInAnonymously: async () => {
      attempts++;
      return { data: { user: { id: "shared-guest" } } };
    },
  });
  assert.deepEqual(
    await Promise.all([ensureGuest(), ensureGuest(), ensureGuest()]),
    Array(3).fill("shared-guest"),
  );
  assert.equal(attempts, 1);
});

test("a registered session bypasses anonymous guest verification", async () => {
  const { ensureGuest } = guest({
    getSession: async () => ({
      data: { session: { user: { id: "account" } } },
    }),
  });
  assert.equal(await ensureGuest(), "account");
});

const anonymousSession = async () => ({
  data: { session: { user: { id: "existing", is_anonymous: true } } },
});

test("a verified anonymous session keeps the existing identity", async () => {
  const { ensureGuest } = guest({
    getSession: anonymousSession,
    getUser: async () => ({ data: { user: { id: "existing" } } }),
  });
  assert.equal(await ensureGuest(), "existing");
});

test("an expired anonymous session is cleared locally before creating a guest", async () => {
  const calls = [];
  const { ensureGuest } = guest({
    getSession: anonymousSession,
    getUser: async () => ({ error: { code: "session_not_found" } }),
    signOut: async (options) => {
      calls.push(options);
      return {};
    },
    signInAnonymously: async () => {
      calls.push("sign-in");
      return { data: { user: { id: "replacement" } } };
    },
  });
  assert.equal(await ensureGuest(), "replacement");
  assert.deepEqual(calls, [{ scope: "local" }, "sign-in"]);
});

test("guest startup retry works after a session lookup fails", async () => {
  let reads = 0;
  const { ensureGuest } = guest({
    getSession: async () =>
      ++reads === 1
        ? { error: new Error("Session read failed") }
        : { data: { session: null } },
  });
  await assert.rejects(ensureGuest(), /Session read failed/);
  assert.equal(await ensureGuest(), "guest");
});

test("guest verification without a user or explicit auth error fails safely", async () => {
  const { ensureGuest } = guest({
    getSession: anonymousSession,
    getUser: async () => ({ data: { user: null } }),
  });
  await assert.rejects(ensureGuest(), /Could not verify your guest session/);
});

test("failure to clear an expired session stops anonymous sign-in", async () => {
  const { ensureGuest } = guest({
    getSession: anonymousSession,
    getUser: async () => ({ error: { code: "session_not_found" } }),
    signOut: async () => ({ error: new Error("Storage unavailable") }),
  });
  await assert.rejects(ensureGuest(), /Storage unavailable/);
});

test("guest signup explains disabled anonymous authentication", async () => {
  const { ensureGuest } = guest({
    signInAnonymously: async () => ({
      error: new Error("Anonymous auth disabled"),
    }),
  });
  await assert.rejects(ensureGuest(), /Enable anonymous sign-ins/);
});

test("guest signup rejects a response missing its user", async () => {
  const { ensureGuest } = guest({
    signInAnonymously: async () => ({ data: { user: null } }),
  });
  await assert.rejects(ensureGuest(), /Could not create a guest identity/);
});

const result = { returnedByServer: true };

function loadSocial(client, rpc) {
  return loadTs("src/infrastructure/social/service.ts", {
    "../supabase/client": { supabase: client },
    "../party/service": { partyError, partyRpc: rpc },
  });
}

test("social services report whether a Supabase client is configured", () => {
  assert.equal(loadSocial(null).socialConfigured(), false);
  assert.equal(loadSocial({}).socialConfigured(), true);
});

test("social errors use the room migration guidance", () => {
  assert.match(
    loadSocial(null).socialError(new Error("PGRST202")),
    /database setup is incomplete/,
  );
});

for (const [method, args, rpc, params] of [
  [
    "ensureProfile",
    [" Host ", " @NEW_User "],
    "profile_ensure",
    { p_username: "new_user", p_display_name: "Host" },
  ],
  [
    "ensureProfile",
    [" Guest "],
    "profile_ensure",
    { p_username: null, p_display_name: "Guest" },
  ],
  ["searchPeople", [" maya "], "profile_search", { p_query: "maya" }],
  ["loadFriends", [], "friend_request_list"],
  [
    "sendFriendRequest",
    [" @Maya "],
    "friend_request_create",
    { p_username: "maya" },
  ],
  [
    "respondToFriendRequest",
    ["request", false],
    "friend_request_respond",
    { p_request_id: "request", p_accept: false },
  ],
  ["removeFriend", ["user"], "friend_remove", { p_user_id: "user" }],
  [
    "inviteFriend",
    ["room", " @Maya "],
    "party_invite_create",
    { p_room_id: "room", p_username: "maya" },
  ],
  ["loadPartyInvites", [], "party_invites_current"],
  [
    "respondToPartyInvite",
    ["invite", true, " Host "],
    "party_invite_respond",
    { p_invite_id: "invite", p_accept: true, p_name: "Host" },
  ],
]) {
  test(`${method} passes the expected arguments to ${rpc}${args.length === 1 && method === "ensureProfile" ? " for a guest" : ""}`, async () => {
    const calls = [];
    const service = loadSocial({}, async (...call) => {
      calls.push(call);
      return result;
    });
    assert.equal(await service[method](...args), result);
    assert.deepEqual(calls, [params === undefined ? [rpc] : [rpc, params]]);
  });
}
