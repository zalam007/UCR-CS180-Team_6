const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

const KEY = "ihunt.audio.preferences.v1";
const defaults = {
  musicEnabled: true, volume: 0.3,
  effectsEnabled: true, effectsVolume: 0.7,
};

function setup(raw = null) {
  const storage = {
    getItem: async (key) => {
      assert.equal(key, KEY);
      return raw;
    },
    setItem: async (key, value) => {
      assert.equal(key, KEY);
      raw = value;
    },
  };
  return loadTs("src/infrastructure/audio/preferences.ts", {
    "@react-native-async-storage/async-storage": storage,
  });
}

test("missing preferences return null", async () => {
  assert.equal(await setup().loadAudioPreferences(), null);
});

test("saved preferences are restored correctly", async () => {
  const saved = { ...defaults, volume: 0.5, musicEnabled: false };
  assert.deepEqual(await setup(JSON.stringify(saved)).loadAudioPreferences(), saved);
});

test("preferences survive a save and load cycle", async () => {
  const api = setup();
  const saved = { ...defaults, effectsEnabled: false, effectsVolume: 0.2 };
  await api.saveAudioPreferences(saved);
  assert.deepEqual(await api.loadAudioPreferences(), saved);
});

test("missing preference fields use defaults", async () => {
  assert.deepEqual(await setup("{}").loadAudioPreferences(), defaults);
});

test("invalid preference types use defaults", async () => {
  const raw = '{"musicEnabled":1,"volume":"bad","effectsEnabled":null,"effectsVolume":1e400}';
  assert.deepEqual(await setup(raw).loadAudioPreferences(), defaults);
});

test("volume values are clamped between zero and one", async () => {
  const api = setup('{"volume":-0.5,"effectsVolume":1.5}');
  assert.deepEqual(await api.loadAudioPreferences(), {
    ...defaults, volume: 0, effectsVolume: 1,
  });
});

test("corrupted JSON rejects so the caller can handle it", async () => {
  await assert.rejects(setup("{broken").loadAudioPreferences(), SyntaxError);
});
