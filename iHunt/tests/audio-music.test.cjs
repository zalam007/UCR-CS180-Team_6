const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

const selected = [];
const { getMusicMode, useGameMusic } = loadTs(
  "src/application/audio/use-game-music.ts",
  {
    react: { useCallback: (fn) => fn },
    "expo-router": { useFocusEffect: (fn) => fn() },
    "./context": {
      useGameAudio: () => ({
        setMode: (mode) => selected.push(mode),
      }),
    },
  }
);

test("Album Hunt selects album music", () => {
  assert.equal(getMusicMode("album"), "album");
});

test("Live Hunt selects hunt music", () => {
  assert.equal(getMusicMode("live"), "hunt");
});

test("Photo Battle selects home music", () => {
  assert.equal(getMusicMode("battle"), "home");
});

test("default soundtrack is home music", () => {
  assert.equal(getMusicMode(), "home");
});

test("screen focus applies the selected soundtrack", () => {
  selected.length = 0;
  useGameMusic("live");
  useGameMusic("album");
  useGameMusic();
  assert.deepEqual(selected, ["hunt", "album", "home"]);
});
