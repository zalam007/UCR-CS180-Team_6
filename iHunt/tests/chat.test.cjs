/* global __dirname */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadChatService({ client, rpc }) {
  const source = fs.readFileSync(
    path.join(__dirname, "../src/infrastructure/chat/service.ts"),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const module = { exports: {} };
  const partyError = (error) =>
    error && typeof error === "object" && "message" in error
      ? String(error.message)
      : "Could not reach the room. Please retry.";

  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require: (name) => {
      if (name === "../party/service") {
        return { partyClient: () => client, partyError, partyRpc: rpc };
      }
      throw new Error(`Unexpected dependency: ${name}`);
    },
    Error,
    Promise,
  });

  return module.exports;
}

test("sendChatMessage trims the message and calls the secure RPC", async () => {
  const calls = [];
  const { sendChatMessage } = loadChatService({
    client: {},
    rpc: async (...args) => {
      calls.push(args);
      return { id: "message-id", body: "Hello" };
    },
  });

  const result = await sendChatMessage("room-id", "match-id", "  Hello  ");

  assert.equal(result.body, "Hello");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "game_chat_send");
  assert.equal(calls[0][1].p_room_id, "room-id");
  assert.equal(calls[0][1].p_match_id, "match-id");
  assert.equal(calls[0][1].p_body, "Hello");
});

test("sendChatMessage rejects empty or oversized messages before sending", async () => {
  let calls = 0;
  const { sendChatMessage } = loadChatService({
    client: {},
    rpc: async () => {
      calls += 1;
      return {};
    },
  });

  await assert.rejects(
    sendChatMessage("room-id", "match-id", "   "),
    /Enter a message first/,
  );
  await assert.rejects(
    sendChatMessage("room-id", "match-id", "x".repeat(201)),
    /200 characters or less/,
  );
  assert.equal(calls, 0);
});

test("loadChatMessages requests the current match messages in order", async () => {
  const calls = [];
  const rows = [{ id: "one", body: "Hello" }];
  const query = {
    select(fields) {
      calls.push(["select", fields]);
      return query;
    },
    eq(field, value) {
      calls.push(["eq", field, value]);
      return query;
    },
    order(field, options) {
      calls.push(["order", field, options]);
      return query;
    },
    limit(value) {
      calls.push(["limit", value]);
      return Promise.resolve({ data: rows, error: null });
    },
  };
  const { loadChatMessages } = loadChatService({
    client: { from: () => query },
    rpc: async () => null,
  });

  assert.deepEqual(await loadChatMessages("match-id"), rows);
  assert.deepEqual(calls.at(-1), ["limit", 50]);
  assert.ok(calls.some((call) => call[0] === "eq" && call[2] === "match-id"));
});
