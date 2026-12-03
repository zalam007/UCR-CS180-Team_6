const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

function loadChatService({ client, rpc }) {
  return loadTs("src/infrastructure/chat/service.ts", {
    "../party/service": {
      partyClient: () => client,
      partyError: (error) => error.message,
      partyRpc: rpc,
    },
  });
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

for (const [name, status, expectsError] of [
  ["channel error", "CHANNEL_ERROR", true],
  ["timeout", "TIMED_OUT", true],
  ["closed channel", "CLOSED", true],
  ["successful subscription", "SUBSCRIBED", false],
]) {
  test(`chat handles ${name} and removes its own channel on cleanup`, () => {
    const errors = [];
    const removed = [];
    const channel = {
      on() {
        return this;
      },
      subscribe(callback) {
        callback(status);
        return this;
      },
    };
    const { subscribeToChat } = loadChatService({
      client: {
        channel: () => channel,
        removeChannel: (value) => removed.push(value),
      },
    });
    const cleanup = subscribeToChat("match", assert.fail, (error) =>
      errors.push(error.message),
    );
    assert.deepEqual(
      errors,
      expectsError ? ["Chat connection was lost. Please retry."] : [],
    );
    cleanup();
    assert.deepEqual(removed, [channel]);
  });
}

test("chat subscribes to inserts for the current match and passes the new message through", () => {
  const message = { id: "new", body: "Ready?" };
  let handleInsert;
  const channel = {
    on(event, filter, callback) {
      assert.equal(event, "postgres_changes");
      assert.deepEqual(filter, {
        event: "INSERT",
        schema: "public",
        table: "game_chat_messages",
        filter: "match_id=eq.match",
      });
      handleInsert = callback;
      return this;
    },
    subscribe() {
      return this;
    },
  };
  const { subscribeToChat } = loadChatService({
    client: {
      channel(name) {
        assert.equal(name, "game-chat:match");
        return channel;
      },
    },
  });
  const delivered = [];
  subscribeToChat("match", (item) => delivered.push(item));
  handleInsert({ new: message });
  assert.deepEqual(delivered, [message]);
});

for (const [name, result] of [
  ["missing rows", { data: null, error: null }],
  ["a query failure", { data: null, error: new Error("Room unavailable") }],
]) {
  test(`chat history handles ${name}`, async () => {
    const query = {
      select() {
        return this;
      },
      eq() {
        return this;
      },
      order() {
        return this;
      },
      limit: async () => result,
    };
    const { loadChatMessages } = loadChatService({
      client: { from: () => query },
    });
    if (result.error) {
      await assert.rejects(loadChatMessages("match"), /Room unavailable/);
    } else {
      assert.deepEqual(await loadChatMessages("match"), []);
    }
  });
}
