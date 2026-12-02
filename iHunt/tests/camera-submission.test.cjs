const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

function setup() {
  const calls = [];
  const ticket = { id: "ticket1" };
  const photo = { uri: "test-photo.jpg" };
  const party = { id: "party1" };

  const { submitGamePhoto } = loadTs(
    "src/application/multiplayer/photo-submission.ts", {
      "../../infrastructure/multiplayer/service": {
        reservePhoto: async (round) => {
          calls.push(["reserve", round]);
          return ticket;
        },
        submitPhoto: async (round, image, upload, onStage) => {
          calls.push(["submit", round, image, upload]);
          return party;
        },
      },
    }
  );
  return { submitGamePhoto, calls, ticket, photo, party };
}

test("new photo submission reserves a ticket before upload", async () => {
  const { submitGamePhoto, calls, ticket, photo, party } = setup();
  const reserved = [], stages = [];
  const result = await submitGamePhoto(
    "round1", photo, null,
    stage => stages.push(stage),
    value => reserved.push(value)
  );
  assert.deepEqual(calls, [
    ["reserve", "round1"],
    ["submit", "round1", photo, ticket],
  ]);
  assert.deepEqual(reserved, [ticket]);
  assert.deepEqual(stages, ["reserving"]);
  assert.equal(result, party);
});

test("retrying a photo reuses its existing upload ticket", async () => {
  const { submitGamePhoto, calls, ticket, photo, party } = setup();
  const result = await submitGamePhoto("round1", photo, ticket);
  assert.deepEqual(calls, [
    ["submit", "round1", photo, ticket],
  ]);
  assert.equal(result, party);
});
