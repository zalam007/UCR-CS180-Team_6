const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTs } = require("./helpers/load-ts.cjs");

const {
  createGame,
  isRejected,
  promptFor,
  promptTier,
  promptTiers,
  reduceGame,
} = loadTs("src/domain/game/engine.ts");

const now = 1000;
const act = (game, action, time = now) =>
  reduceGame(game, action, time, () => 0);
const start = (game) => act(game, { type: "start" });
const photo = (game, id, time = now) =>
  act(game, { type: "photo", id, uri: `photo-${id}` }, time);
const close = (game) => act(game, { type: "close" });
const settle = (game) => act(game, { type: "settle" });
const use = (game, powerup, time = now, id = "0") =>
  act(game, { type: "powerup", id, powerup }, time);
const player = (game, id = "0") => game.players.find((p) => p.id === id);

function lobby(mode = "album", settings = {}) {
  const solo = createGame(mode, "Host");
  const host = player(solo);
  return {
    ...solo,
    ...settings,
    players: [
      host,
      ...["1", "2"].map((id) => ({ ...host, id, name: `Player ${id}` })),
    ],
  };
}

function withPlayer(game, id, changes) {
  return {
    ...game,
    players: game.players.map((p) => (p.id === id ? { ...p, ...changes } : p)),
  };
}

for (const [round, expected] of [
  [1, "easy"],
  [2, "easy"],
  [3, "medium"],
  [4, "medium"],
  [5, "hard"],
]) {
  test(`mixed round ${round} uses the ${expected} prompt tier`, () => {
    assert.equal(promptTier("mixed", round), expected);
    assert.equal(
      promptFor({ difficulty: "mixed", round }),
      promptTiers[expected][round - 1],
    );
  });
}

for (const difficulty of ["easy", "medium", "hard"]) {
  test(`${difficulty} stays fixed and wraps after its last prompt`, () => {
    const list = promptTiers[difficulty];
    assert.equal(promptTier(difficulty, list.length), difficulty);
    assert.equal(promptFor({ difficulty, round: list.length }), list.at(-1));
    assert.equal(promptFor({ difficulty, round: list.length + 1 }), list[0]);
  });
}

for (const [mode, seconds, phase, closeSeconds] of [
  ["album", 30, "reveal", 10],
  ["live", 60, "reveal", 10],
  ["battle", 60, "voting", 15],
]) {
  test(`${mode} opens submission and ${phase} with their own deadlines`, () => {
    const live = start(lobby(mode));
    assert.equal(live.deadline, now + seconds * 1000);
    const closed = close(live);
    assert.equal(closed.phase, phase);
    assert.equal(closed.deadline, now + closeSeconds * 1000);
  });
}

test("a solo player cannot start a local round", () => {
  const game = createGame("album");
  assert.equal(start(game), game);
});

test("a lobby settings update changes the timer, round count, powerups, difficulty and everyone's lives", () => {
  const game = act(lobby(), {
    type: "settings",
    timer: 45,
    lives: 4,
    rounds: 8,
    powerups: true,
    difficulty: "hard",
  });
  assert.equal(game.timer, 45);
  assert.equal(game.rounds, 8);
  assert.equal(game.maxLives, 4);
  assert.equal(game.powerups, true);
  assert.equal(game.difficulty, "hard");
  assert.deepEqual(
    game.players.map((p) => p.lives),
    [4, 4, 4],
  );
});

test("changing other settings preserves the selected difficulty", () => {
  const game = act(lobby("album", { difficulty: "medium" }), {
    type: "settings",
    timer: 45,
    lives: 4,
    rounds: 8,
    powerups: true,
  });
  assert.equal(game.difficulty, "medium");
});

test("settings cannot change after a round starts", () => {
  const game = start(lobby());
  assert.equal(
    act(game, {
      type: "settings",
      timer: 1,
      lives: 1,
      rounds: 1,
      powerups: true,
    }),
    game,
  );
});

test("leaving an empty lobby clears the host", () => {
  const game = act(createGame("album"), { type: "leave-lobby" });
  assert.deepEqual(game.players, []);
  assert.equal(game.host, "");
});

test("a guest leaving the lobby preserves the existing host", () => {
  const game = act(lobby("album", { host: "2" }), { type: "leave-lobby" });
  assert.equal(game.host, "2");
  assert.deepEqual(
    game.players.map((p) => p.id),
    ["1", "2"],
  );
});

for (const [name, changes] of [
  ["departed", { departed: true }],
  ["skipped", { skipped: true }],
  ["eliminated", { lives: 0 }],
]) {
  test(`Album Hunt refuses a photo from a ${name} player`, () => {
    const game = withPlayer(start(lobby()), "1", changes);
    assert.equal(player(photo(game, "1"), "1").photo, undefined);
  });
}

test("a submission one millisecond before the deadline records the exact time", () => {
  const game = start(lobby());
  const time = game.deadline - 1;
  assert.deepEqual(player(photo(game, "1", time), "1"), {
    ...player(game, "1"),
    photo: "photo-1",
    photoAt: time,
  });
});

function judging() {
  return close(photo(photo(start(lobby()), "0"), "1"));
}

const judge = (game, reviewer, target, accept, time = now) =>
  act(game, { type: "judge", reviewer, target, accept }, time);

for (const [name, reviewer, target, changes, late] of [
  ["self judgment", "1", "1"],
  ["unknown reviewer", "missing", "1"],
  ["departed reviewer", "2", "1", ["2", { departed: true }]],
  ["eliminated reviewer", "2", "1", ["2", { lives: 0 }]],
  ["target without a photo", "1", "2"],
  ["departed target", "2", "1", ["1", { departed: true }]],
  ["judgment at the deadline", "2", "1", null, true],
]) {
  test(`reveal refuses ${name}`, () => {
    const game = changes ? withPlayer(judging(), ...changes) : judging();
    assert.equal(
      judge(game, reviewer, target, false, late ? game.deadline : now),
      game,
    );
  });
}

test("a player cannot change their recorded rejection to an acceptance", () => {
  const game = judge(judging(), "2", "1", false);
  assert.deepEqual(game.judgments, { 1: { 2: false } });
  assert.equal(judge(game, "2", "1", true), game);
  assert.equal(player(settle(game), "1").lives, 2);
});

test("split peer judgments accept a photo even if its recorded review rejected it", () => {
  let game = withPlayer(judging(), "1", { review: "rejected" });
  game = judge(judge(game, "0", "1", true), "2", "1", false);
  assert.equal(isRejected(game, player(game, "1")), false);
  assert.equal(player(settle(game), "1").lives, 3);
});

test("when the sole reviewer leaves, settlement falls back to the recorded review", () => {
  let game = withPlayer(judging(), "1", { review: "rejected" });
  game = withPlayer(judge(game, "2", "1", true), "2", { departed: true });
  assert.equal(isRejected(game, player(game, "1")), true);
  assert.equal(player(settle(game), "1").lives, 2);
});

function powerGame(powerups, changes = {}, mode = "album") {
  return withPlayer(start(lobby(mode, { powerups: true })), "0", {
    powerups,
    ...changes,
  });
}

test("extra time extends the deadline by 15 seconds and consumes just one copy", () => {
  const game = powerGame(["extraTime", "extraTime"]);
  const updated = use(game, "extraTime");
  assert.equal(updated.deadline, game.deadline + 15_000);
  assert.deepEqual(player(updated).powerups, ["extraTime"]);
  assert.deepEqual(player(game).powerups, ["extraTime", "extraTime"]);
});

test("extra life heals one life and is kept when health is already full", () => {
  const game = powerGame(["extraLife"], { lives: 2 });
  const healed = use(game, "extraLife");
  assert.equal(player(healed).lives, 3);
  assert.deepEqual(player(healed).powerups, []);
  const full = powerGame(["extraLife"]);
  assert.equal(use(full, "extraLife"), full);
});

for (const [powerup, flag] of [
  ["shield", "shielded"],
  ["skipRound", "skipped"],
]) {
  test(`${powerup} protects a missed submission and expires after the round`, () => {
    let game = use(powerGame([powerup]), powerup);
    assert.equal(player(game)[flag], true);
    assert.deepEqual(player(game).powerups, []);
    game = settle(close(game));
    assert.equal(player(game).lives, 3);
    assert.equal(player(game, "1").lives, 2);
    assert.equal(player(act(game, { type: "next" }))[flag], false);
  });
}

for (const [name, powerup, makeGame] of [
  [
    "powerups are disabled",
    "extraTime",
    () => ({ ...powerGame(["extraTime"]), powerups: false }),
  ],
  [
    "the player has left",
    "extraTime",
    () => powerGame(["extraTime"], { departed: true }),
  ],
  [
    "the player is eliminated",
    "extraTime",
    () => powerGame(["extraTime"], { lives: 0 }),
  ],
  ["the item is not owned", "extraTime", () => powerGame([])],
  [
    "the item is incompatible with Battle",
    "shield",
    () => powerGame(["shield"], {}, "battle"),
  ],
  [
    "submission is already closed",
    "extraTime",
    () => close(powerGame(["extraTime"])),
  ],
  [
    "the player already submitted",
    "skipRound",
    () => photo(powerGame(["skipRound"]), "0"),
  ],
  [
    "the player already skipped",
    "skipRound",
    () => powerGame(["skipRound"], { skipped: true }),
  ],
  [
    "a shield is already active",
    "shield",
    () => powerGame(["shield"], { shielded: true }),
  ],
]) {
  test(`powerup is kept when ${name}`, () => {
    const game = makeGame();
    assert.equal(use(game, powerup), game);
  });
}

test("powerups cannot be activated at the deadline or by an unknown player", () => {
  const game = powerGame(["extraTime"]);
  assert.equal(use(game, "extraTime", game.deadline), game);
  assert.equal(use(game, "extraTime", now, "unknown"), game);
});

test("Album Hunt awards the earliest accepted player and excludes departed players", () => {
  let game = powerGame([]);
  game = photo(photo(photo(game, "0"), "1", now + 1), "2", now + 2);
  game = withPlayer(game, "0", { departed: true });
  game = withPlayer(game, "1", { review: "rejected" });
  game = settle(close(game));
  assert.deepEqual(game.award, { id: "2", powerup: "extraTime" });
  assert.deepEqual(player(game, "2").powerups, ["extraTime"]);
});

test("an Album Hunt winner below maximum lives can earn extra life", () => {
  const game = powerGame([], { lives: 2 });
  assert.deepEqual(settle(close(photo(game, "0"))).award, {
    id: "0",
    powerup: "extraLife",
  });
});

test("a winner with a full inventory keeps both items and receives no new item", () => {
  const inventory = ["shield", "skipRound"];
  const game = settle(close(photo(powerGame(inventory), "0")));
  assert.deepEqual(game.award, { id: "0", powerup: null });
  assert.deepEqual(player(game).powerups, inventory);
});

const vote = (game, voter, target) =>
  act(game, { type: "vote", voter, target });

test("Battle awards a tied round to the player who submitted earlier", () => {
  let game = close(
    photo(photo(powerGame([], {}, "battle"), "0", now + 1), "1"),
  );
  game = settle(vote(vote(game, "0", "1"), "1", "0"));
  assert.equal(player(game).score, 1);
  assert.equal(player(game, "1").score, 1);
  assert.deepEqual(game.award, { id: "1", powerup: "extraTime" });
});

test("Battle gives no award or points for votes involving departing players", () => {
  let game = close(photo(photo(powerGame([], {}, "battle"), "0"), "1"));
  game = vote(vote(game, "0", "1"), "1", "0");
  game = settle(withPlayer(game, "1", { departed: true }));
  assert.equal(game.award, null);
  assert.deepEqual(
    game.players.map((p) => p.score),
    [0, 0, 0],
  );
});

test("advancing a round clears round data but retains progress and inventory", () => {
  let game = photo(powerGame(["extraTime"]), "0");
  game = settle(judge(close(game), "1", "0", true));
  const next = act(game, { type: "next" });
  assert.equal(next.round, 2);
  assert.equal(next.phase, "submission");
  assert.equal(next.deadline, now + 30_000);
  assert.equal(next.applied, false);
  assert.equal(next.award, null);
  assert.deepEqual(next.judgments, {});
  assert.deepEqual(next.votes, {});
  assert.deepEqual(player(next).powerups, player(game).powerups);
  assert.equal(player(next).photo, undefined);
  assert.equal(player(next).photoAt, undefined);
  assert.equal(player(next, "2").lives, 2);
});

test("forfeiting in Battle keeps the match running with two other players and transfers host", () => {
  const game = act(start(lobby("battle")), { type: "forfeit" });
  assert.equal(game.host, "1");
  assert.equal(game.phase, "submission");
  assert.equal(player(game).departed, true);
});
