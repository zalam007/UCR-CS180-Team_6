const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");
function service(auth) { return loadTs("src/infrastructure/party/service.ts", { "../supabase/client": { supabase: { auth } } }); }
test("deleted guest session is replaced with a new anonymous identity", async () => {
  const calls = [];
  const auth = {
    getSession: async () => ({ data: { session: { user: { id: "old", is_anonymous: true } } }, error: null }),
    getUser: async () => ({ data: { user: null }, error: { code: "user_not_found" } }),
    signOut: async (opts) => { calls.push(opts); return { error: null }; },
    signInAnonymously: async () => ({ data: { user: { id: "new" } }, error: null }),
  };
  assert.equal(await service(auth).ensureGuest(), "new");
  assert.deepEqual(calls, [{ scope: "local" }]);
});
test("a network failure does not discard an existing guest", async () => {
  let signedOut = false;
  const auth = {
    getSession: async () => ({ data: { session: { user: { id: "old", is_anonymous: true } } }, error: null }),
    getUser: async () => ({ data: { user: null }, error: { code: "unexpected_failure" } }),
    signOut: async () => { signedOut = true; },
  };
  await assert.rejects(service(auth).ensureGuest());
  assert.equal(signedOut, false);
});
