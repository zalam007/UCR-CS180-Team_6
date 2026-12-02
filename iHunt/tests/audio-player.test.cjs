const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const source = fs.readFileSync(
  path.join(__dirname, "../src/infrastructure/audio/player.ts"),
  "utf8"
);

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
  },
}).outputText;

const mod = { exports: {} };

const mocks = {
  "react-native": { Platform: { OS: "ios" } },
  "expo-audio": {},
  "./assets": {},
};

new Function("require", "module", "exports", compiled)(
  (name) => {
    if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`);
    return mocks[name];
  },
  mod,
  mod.exports
);

const { configurePlayer, setPlayback, replaySound } = mod.exports;

test("music player applies looping and volume", () => {
  const player = {};
  configurePlayer(player, true, 0.3);
  assert.equal(player.loop, true);
  assert.equal(player.volume, 0.3);
});

test("playback starts when enabled", () => {
  let played = 0;
  setPlayback({ playing: false, play: () => played++ }, true);
  assert.equal(played, 1);
});

test("playback pauses when disabled", () => {
  let paused = 0;
  setPlayback({ playing: true, pause: () => paused++ }, false);
  assert.equal(paused, 1);
});

test("playing audio does not restart unnecessarily", () => {
  let played = 0;
  setPlayback({ playing: true, play: () => played++ }, true);
  assert.equal(played, 0);
});

test("sound effect resets before replaying", async () => {
  const calls = [];
  const player = {
    pause: () => calls.push("pause"),
    seekTo: async (position) => calls.push(position),
    play: () => calls.push("play"),
  };
  await replaySound(player, 0.7);
  assert.deepEqual(calls, ["pause", 0, "play"]);
  assert.equal(player.volume, 0.7);
  assert.equal(player.loop, false);
});
