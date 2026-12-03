const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

const ticket = {
  id: "ticket",
  object_path: "round/photo.jpg",
  request: "request",
};
const photo = { uri: "resized.jpg", base64: "encoded", bytes: 100 };
const party = { id: "party" };

function harness(options = {}) {
  const calls = [];
  const buffer = new ArrayBuffer(options.bytes ?? photo.bytes);
  const saveResult = Object.hasOwn(options, "saveResult")
    ? options.saveResult
    : photo;
  const service = loadTs("src/infrastructure/multiplayer/service.ts", {
    "base64-arraybuffer": {
      decode(value) {
        assert.equal(value, photo.base64);
        return buffer;
      },
    },
    "expo-image-manipulator": {
      SaveFormat: { JPEG: "jpeg" },
      ImageManipulator: {
        manipulate(uri) {
          calls.push(["read", uri]);
          return {
            resize: (size) => calls.push(["resize", size]),
            release: () => calls.push("release context"),
            renderAsync: async () => ({
              saveAsync: async (settings) => {
                calls.push(["save", settings]);
                return saveResult;
              },
              release: () => calls.push("release image"),
            }),
          };
        },
      },
    },
    "expo-crypto": { randomUUID: () => ticket.request },
    "../party/service": {
      partyRpc: async (name, args) => {
        calls.push([name, args]);
        if (name === "game_reserve_upload") {
          return { id: ticket.id, object_path: ticket.object_path };
        }
        if (name === "game_submit" && options.finalizeError)
          throw options.finalizeError;
        return party;
      },
      partyClient: () => ({
        storage: {
          from: (bucket) => ({
            upload: async (path, payload, settings) => {
              assert.equal(payload, buffer);
              calls.push(["upload", bucket, path, settings]);
              return { error: options.uploadError };
            },
          }),
        },
        functions: {
          invoke: async (_name, { body, timeout }) => {
            calls.push(["media", body, timeout]);
            return options.mediaResult ?? { data: { valid: true } };
          },
        },
      }),
    },
  });
  return { service, calls };
}

for (const [name, width, height, expected] of [
  ["landscape", 2560, 1440, { width: 1280, height: 720 }],
  ["portrait", 1440, 2560, { width: 720, height: 1280 }],
  ["small", 640, 480, { width: 640, height: 480 }],
  ["very narrow", 1, 3000, { width: 1, height: 1280 }],
]) {
  test(`preparing a ${name} photo produces a bounded JPEG and releases native resources`, async () => {
    const { service, calls } = harness();
    assert.deepEqual(
      await service.preparePhoto({ uri: "original.png", width, height }),
      photo,
    );
    assert.deepEqual(calls, [
      ["read", "original.png"],
      ["resize", expected],
      ["save", { format: "jpeg", compress: 0.65, base64: true }],
      "release context",
      "release image",
    ]);
  });
}

test("photo preparation reports a missing encoded image after releasing resources", async () => {
  const { service, calls } = harness({ saveResult: { uri: "unencoded.jpg" } });
  await assert.rejects(
    service.preparePhoto({ uri: "source.jpg", width: 10, height: 10 }),
    /Could not prepare/,
  );
  assert.deepEqual(calls.slice(-2), ["release context", "release image"]);
});

test("photo preparation accepts exactly one MiB of decoded image data", async () => {
  const { service } = harness({ bytes: 1_048_576 });
  const prepared = await service.preparePhoto({
    uri: "original.jpg",
    width: 1280,
    height: 1280,
  });
  assert.equal(prepared.bytes, 1_048_576);
});

test("photo preparation rejects even one byte over its decoded size limit", async () => {
  const { service } = harness({ bytes: 1_048_577 });
  await assert.rejects(
    service.preparePhoto({ uri: "source.jpg", width: 10, height: 10 }),
    /over 1 MB/,
  );
});

test("reserving a photo saves the request ID needed to finalize or retry", async () => {
  const { service, calls } = harness();
  assert.deepEqual(await service.reservePhoto("round"), ticket);
  assert.deepEqual(calls, [
    ["game_reserve_upload", { p_round_id: "round", p_request_id: "request" }],
  ]);
});

test("activating a multiplayer powerup sends its round ID and type", async () => {
  const { service, calls } = harness();
  assert.equal(await service.playPowerup("round", "shield"), party);
  assert.deepEqual(calls, [
    ["game_use_powerup", { p_round_id: "round", p_powerup: "shield" }],
  ]);
});

const upload = [
  "upload",
  "game-photos",
  ticket.object_path,
  { contentType: "image/jpeg", upsert: false },
];
const validate = [
  "media",
  { action: "validate", upload_id: ticket.id },
  25_000,
];
const finalize = [
  "game_submit",
  { p_round_id: "round", p_upload_id: ticket.id, p_request_id: ticket.request },
];

test("photo submission uploads once, validates the ticket and then finalizes", async () => {
  const { service, calls } = harness();
  const result = await service.submitPhoto("round", photo, ticket, (stage) =>
    calls.push(stage),
  );
  assert.equal(result, party);
  assert.deepEqual(calls, [
    "uploading",
    upload,
    "validating",
    validate,
    "finalizing",
    finalize,
  ]);
});

for (const message of ["Object already exists", "Duplicate resource"]) {
  test(`submission retries continue to validation after storage reports "${message}"`, async () => {
    const { service, calls } = harness({ uploadError: new Error(message) });
    assert.equal(await service.submitPhoto("round", photo, ticket), party);
    assert.deepEqual(calls, [upload, validate, finalize]);
  });
}

test("a rejected upload never validates or finalizes the photo", async () => {
  const error = new Error("Storage unavailable");
  const { service, calls } = harness({ uploadError: error });
  await assert.rejects(
    service.submitPhoto("round", photo, ticket),
    (caught) => caught === error,
  );
  assert.deepEqual(calls, [upload]);
});

test("a failed photo validation never finalizes the submission", async () => {
  const { service, calls } = harness({
    mediaResult: { data: { error: "Photo invalid" } },
  });
  await assert.rejects(
    service.submitPhoto("round", photo, ticket),
    /Photo invalid/,
  );
  assert.deepEqual(calls, [upload, validate]);
});

for (const [name, response, expected] of [
  [
    "a service message",
    { status: 400, json: async () => ({ message: "Bad ticket" }) },
    /Bad ticket/,
  ],
  [
    "an unauthorized request",
    { status: 401, json: async () => ({}) },
    /authorization failed/,
  ],
  [
    "a forbidden request",
    { status: 403, json: async () => ({}) },
    /authorization failed/,
  ],
  [
    "an unexpected service status",
    { status: 502, json: async () => null },
    /error \(502\)/,
  ],
  [
    "an unrecognized response",
    { json: async () => null },
    /Photo service unavailable/,
  ],
]) {
  test(`media errors explain ${name}`, async () => {
    const { service } = harness({
      mediaResult: { error: { context: response } },
    });
    await assert.rejects(service.mediaCall({ action: "validate" }), expected);
  });
}

test("retrying after a validation outage finalizes the already-stored photo with the original request ID", async () => {
  const options = {
    mediaResult: { data: { error: "Photo service unavailable" } },
  };
  const { service, calls } = harness(options);
  const { submitGamePhoto } = loadTs(
    "src/application/multiplayer/photo-submission.ts",
    {
      "../../infrastructure/multiplayer/service": service,
    },
  );
  let savedTicket;
  const onStage = (stage) => calls.push(stage);
  await assert.rejects(
    submitGamePhoto("round", photo, null, onStage, (value) => {
      savedTicket = value;
    }),
    /Photo service unavailable/,
  );
  assert.deepEqual(savedTicket, ticket);
  assert.deepEqual(calls, [
    "reserving",
    [
      "game_reserve_upload",
      { p_round_id: "round", p_request_id: ticket.request },
    ],
    "uploading",
    upload,
    "validating",
    validate,
  ]);

  calls.length = 0;
  options.mediaResult = { data: { valid: true } };
  options.uploadError = new Error("Object already exists");
  assert.equal(
    await submitGamePhoto("round", photo, savedTicket, onStage, assert.fail),
    party,
  );
  assert.deepEqual(calls, [
    "reserving",
    "uploading",
    upload,
    "validating",
    validate,
    "finalizing",
    finalize,
  ]);
});

test("a failed finalization preserves the reserved ticket and surfaces the server error", async () => {
  const failure = new Error("Round ended before finalization");
  const { service, calls } = harness({ finalizeError: failure });
  const { submitGamePhoto } = loadTs(
    "src/application/multiplayer/photo-submission.ts",
    {
      "../../infrastructure/multiplayer/service": service,
    },
  );
  const reserved = [];
  await assert.rejects(
    submitGamePhoto("round", photo, null, undefined, (value) =>
      reserved.push(value),
    ),
    (error) => error === failure,
  );
  assert.deepEqual(reserved, [ticket]);
  assert.deepEqual(calls.slice(-3), [upload, validate, finalize]);
});

test("a retry with an expired ticket surfaces the validation error before finalizing", async () => {
  const { service, calls } = harness({
    uploadError: new Error("Object already exists"),
    mediaResult: { data: { error: "Upload ticket expired" } },
  });
  const { submitGamePhoto } = loadTs(
    "src/application/multiplayer/photo-submission.ts",
    {
      "../../infrastructure/multiplayer/service": service,
    },
  );
  await assert.rejects(
    submitGamePhoto("round", photo, ticket, undefined, assert.fail),
    /Upload ticket expired/,
  );
  assert.deepEqual(calls, [upload, validate]);
});
