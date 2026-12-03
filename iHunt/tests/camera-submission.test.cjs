const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

function setup({ reserveError, submitError } = {}) {
  const calls = [];
  const ticket = { id: "ticket1" };
  const photo = { uri: "test-photo.jpg" };
  const party = { id: "party1" };

  const { submitGamePhoto } = loadTs(
    "src/application/multiplayer/photo-submission.ts",
    {
      "../../infrastructure/multiplayer/service": {
        reservePhoto: async (round) => {
          calls.push(["reserve", round]);
          if (reserveError) throw reserveError;
          return ticket;
        },
        submitPhoto: async (round, image, upload, onStage) => {
          calls.push(["submit", round, image, upload]);
          onStage?.("uploading");
          if (submitError) throw submitError;
          onStage?.("validating");
          onStage?.("finalizing");
          return party;
        },
      },
    },
  );
  return { submitGamePhoto, calls, ticket, photo, party };
}

test("new photo submission reserves a ticket before upload", async () => {
  const { submitGamePhoto, calls, ticket, photo, party } = setup();
  const reserved = [],
    stages = [];
  const result = await submitGamePhoto(
    "round1",
    photo,
    null,
    (stage) => stages.push(stage),
    (value) => reserved.push(value),
  );
  assert.deepEqual(calls, [
    ["reserve", "round1"],
    ["submit", "round1", photo, ticket],
  ]);
  assert.deepEqual(reserved, [ticket]);
  assert.deepEqual(stages, [
    "reserving",
    "uploading",
    "validating",
    "finalizing",
  ]);
  assert.equal(result, party);
});

test("retrying a photo reuses its existing upload ticket", async () => {
  const { submitGamePhoto, calls, ticket, photo, party } = setup();
  const result = await submitGamePhoto("round1", photo, ticket);
  assert.deepEqual(calls, [["submit", "round1", photo, ticket]]);
  assert.equal(result, party);
});

test("a reservation failure stops before upload and never reports a ticket", async () => {
  const error = new Error("Round closed");
  const { submitGamePhoto, calls, photo } = setup({ reserveError: error });
  const stages = [];
  await assert.rejects(
    submitGamePhoto(
      "round1",
      photo,
      null,
      (stage) => stages.push(stage),
      assert.fail,
    ),
    (caught) => caught === error,
  );
  assert.deepEqual(calls, [["reserve", "round1"]]);
  assert.deepEqual(stages, ["reserving"]);
});

test("a new submission can reserve and upload without progress callbacks", async () => {
  const { submitGamePhoto, calls, photo, ticket, party } = setup();
  assert.equal(await submitGamePhoto("round1", photo, null), party);
  assert.deepEqual(calls, [
    ["reserve", "round1"],
    ["submit", "round1", photo, ticket],
  ]);
});

test("the reserved ticket is available before upload even if upload fails", async () => {
  const error = new Error("Connection lost");
  const { submitGamePhoto, calls, photo, ticket } = setup({
    submitError: error,
  });
  await assert.rejects(
    submitGamePhoto(
      "round1",
      photo,
      null,
      (stage) => calls.push(stage),
      (value) => calls.push(["ticket", value]),
    ),
    (caught) => caught === error,
  );
  assert.deepEqual(calls, [
    "reserving",
    ["reserve", "round1"],
    ["ticket", ticket],
    ["submit", "round1", photo, ticket],
    "uploading",
  ]);
});
