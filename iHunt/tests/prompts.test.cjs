/* global __dirname */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadTs } = require("./helpers/load-ts.cjs");

test("local and multiplayer difficulty pools contain the same distinct prompts", () => {
  const { promptTiers } = loadTs("src/domain/game/engine.ts");
  const sql = fs.readFileSync(path.join(__dirname, "../../supabase/migrations/20261203000600_harder_prompts.sql"), "utf8");
  for (const [tier, pattern] of Object.entries({
    easy: /when 'easy' then array\[([\s\S]*?)\]/,
    medium: /when 'medium' then array\[([\s\S]*?)\]/,
    hard: /else array\[([\s\S]*?)\]/,
  })) {
    const match = sql.match(pattern);
    assert.ok(match, `Missing ${tier} pool`);
    const remote = Array.from(match[1].matchAll(/'((?:[^']|'')*)'/g), (item) => item[1].replace(/''/g, "'"));
    assert.deepEqual(remote, promptTiers[tier]);
    assert.equal(new Set(remote).size, remote.length);
    assert.equal(remote.length, tier === "hard" ? 42 : 30);
  }
});
