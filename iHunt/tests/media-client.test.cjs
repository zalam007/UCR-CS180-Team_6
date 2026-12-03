const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

function makeService(result) {
  const client = { functions: { invoke: async () => result } };
  return loadTs("src/infrastructure/multiplayer/service.ts", {
    "base64-arraybuffer": { decode: () => new ArrayBuffer(0) },
    "expo-image-manipulator": {},
    "expo-crypto": {},
    "../party/service": { partyClient: () => client },
  });
}

test("shows a function error from a React Native-like response", async () => {
  const response = { status: 400, json: async () => ({ error: "Photo upload is incomplete. Retry submission." }) };
  const { mediaCall } = makeService({ data: null, error: { name: "FunctionsHttpError", context: response } });
  await assert.rejects(mediaCall({ action: "validate" }), /Photo upload is incomplete/);
});

test("distinguishes unavailable network, timeout, and missing function", async () => {
  for (const [error, pattern] of [
    [{ name: "FunctionsFetchError", context: new Error("Network request failed") }, /internet connection/],
    [{ name: "FunctionsFetchError", context: { name: "AbortError" } }, /timed out/],
    [{ name: "FunctionsHttpError", context: { status: 404, json: async () => { throw Error("not JSON"); } } }, /not found/],
  ]) {
    const { mediaCall } = makeService({ data: null, error });
    await assert.rejects(mediaCall({ action: "validate" }), pattern);
  }
});

test("returns successful validation responses", async () => {
  const { mediaCall } = makeService({ data: { valid: true }, error: null });
  assert.deepEqual(await mediaCall({ action: "validate" }), { valid: true });
});
