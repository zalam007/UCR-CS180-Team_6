const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

function setup() {
  const sounds = [], refs = [];
  let index = 0;
  const { useGameSounds } = loadTs(
    "src/application/audio/use-game-sounds.ts", {
      react: {
        useRef: (value) => refs[index++] ??= { current: value },
        useEffect: (fn) => fn(),
      },
      "./context": {
        useGameAudio: () => ({
          playEffect: async (sound) => sounds.push(sound),
        }),
      },
    }
  );
  const match = {
    id: "match1", status: "active", mode: "album",
    players: [{ user_id: "me", lives: 3, submitted: false }],
    round: { id: "round1", phase: "submission", results: [] },
  };
  const render = (seconds = 0) => {
    index = 0;
    useGameSounds(match, "me", seconds);
  };
  return { match, render, sounds };
}

test("countdown plays once during the final five seconds", () => {
  const { render, sounds } = setup();
  render(6);
  assert.deepEqual(sounds, []);
  render(5);
  render(4);
  assert.deepEqual(sounds, ["countdown"]);
});

test("submitted players do not hear countdown", () => {
  const { match, render, sounds } = setup();
  match.players[0].submitted = true;
  render(3);
  assert.deepEqual(sounds, []);
});

test("life loss plays damage only once per round", () => {
  const { match, render, sounds } = setup();
  match.round.results = [{ user_id: "me", life_lost: 1 }];
  render();
  render();
  assert.deepEqual(sounds, ["damage"]);
});

test("match results play victory or defeat but not for draws", () => {
  for (const [outcome, winners, expected] of [
    ["win", ["me"], ["victory"]],
    ["win", ["other"], ["defeat"]],
    ["draw", [], []],
  ]) {
    const { match, render, sounds } = setup();
    Object.assign(match, { status: "finished", outcome, winners });
    render();
    render();
    assert.deepEqual(sounds, expected);
  }
});
