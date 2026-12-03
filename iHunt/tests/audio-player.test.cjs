const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

const mod = {
  exports: loadTs("src/infrastructure/audio/player.ts", {
    "react-native": { Platform: { OS: "ios" } },
    "expo-audio": {},
    "./assets": {},
  }),
};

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

const tracks = { home: "home.mp3", album: "album.mp3", hunt: "hunt.mp3" };
const effects = Object.fromEntries(
  ["click", "countdown", "damage", "defeat", "submit", "victory"].map(
    (sound) => [sound, `${sound}.mp3`],
  ),
);

function loadPlayer(os, audio = {}) {
  return loadTs("src/infrastructure/audio/player.ts", {
    "react-native": { Platform: { OS: os } },
    "expo-audio": audio,
    "./assets": { musicAssets: tracks, effectAssets: effects },
  });
}

test("music and effect players load the assets for each named soundtrack and cue", () => {
  const useAudioPlayer = (asset) => ({ asset });
  const { useMusicPlayers, useEffectPlayers } = loadPlayer("ios", {
    useAudioPlayer,
  });
  for (const [players, assets] of [
    [useMusicPlayers(), tracks],
    [useEffectPlayers(), effects],
  ]) {
    assert.deepEqual(
      players,
      Object.fromEntries(
        Object.entries(assets).map(([name, asset]) => [name, { asset }]),
      ),
    );
  }
});

test("native audio opts into playback in silent mode", async () => {
  const calls = [];
  const { configureAudio } = loadPlayer("ios", {
    setAudioModeAsync: async (options) => calls.push(options),
  });
  await configureAudio();
  assert.deepEqual(calls, [{ playsInSilentMode: true }]);
});

function mockPlayers() {
  return Object.fromEntries(
    Object.keys(tracks).map((name) => [
      name,
      {
        playing: name === "home",
        get paused() {
          return !this.playing;
        },
        play() {
          this.playing = true;
        },
        pause() {
          this.playing = false;
        },
      },
    ]),
  );
}

test("switching native music pauses the old soundtrack and starts only the new one", () => {
  const { manageMusicPlayback } = loadPlayer("ios");
  const players = mockPlayers();
  manageMusicPlayback(players, "album", true);
  assert.deepEqual(
    Object.values(players).map((player) => player.playing),
    [false, true, false],
  );
  manageMusicPlayback(players, "album", false);
  assert.ok(Object.values(players).every((player) => !player.playing));
});

function browser(t, activated) {
  const listeners = new Map();
  const changes = new Map();
  function replace(name, value) {
    changes.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  replace("document", {
    addEventListener(name, handler, capture) {
      assert.equal(capture, true);
      listeners.set(name, handler);
    },
    removeEventListener(name, handler, capture) {
      assert.equal(capture, true);
      assert.equal(listeners.get(name), handler);
      listeners.delete(name);
    },
  });
  replace("navigator", { userActivation: { hasBeenActive: activated } });
  t.after(() => {
    for (const [name, descriptor] of changes) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return listeners;
}

test("browser music waits for a gesture, surfaces playback errors and removes listeners on cleanup", (t) => {
  const listeners = browser(t, false);
  const warn = t.mock.method(console, "warn", () => {});
  const players = mockPlayers();
  const { manageMusicPlayback } = loadPlayer("web");
  let listener;
  let removed = false;
  players.album.addListener = (event, callback) => {
    assert.equal(event, "playbackStatusUpdate");
    listener = callback;
    return {
      remove() {
        removed = true;
      },
    };
  };

  const stop = manageMusicPlayback(players, "album", true);
  assert.equal(players.home.playing, false);
  assert.equal(players.album.playing, false);
  assert.deepEqual([...listeners.keys()], ["click", "keydown"]);
  listeners.get("keydown")();
  assert.equal(players.album.playing, true);
  listener({ error: "Audio blocked" });
  assert.deepEqual(warn.mock.calls[0].arguments, [
    "[iHunt audio]",
    "album",
    "Audio blocked",
  ]);
  stop();
  assert.equal(listeners.size, 0);
  assert.equal(removed, true);
});

test("activated browsers start the selected soundtrack immediately", (t) => {
  browser(t, true);
  const players = mockPlayers();
  players.hunt.addListener = () => ({ remove() {} });
  const stop = loadPlayer("web").manageMusicPlayback(players, "hunt", true);
  assert.deepEqual(
    Object.values(players).map((player) => player.playing),
    [false, false, true],
  );
  stop();
});

test("disabling web music stops every track without registering gesture listeners", (t) => {
  const listeners = browser(t, false);
  const players = mockPlayers();
  const stop = loadPlayer("web").manageMusicPlayback(players, "home", false);
  assert.equal(stop, undefined);
  assert.ok(Object.values(players).every((player) => !player.playing));
  assert.equal(listeners.size, 0);
});

test("web music is safe to initialize without a browser document", () => {
  assert.equal(
    loadPlayer("web").manageMusicPlayback(mockPlayers(), "home", true),
    undefined,
  );
});
