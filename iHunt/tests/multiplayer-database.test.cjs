/* global __dirname */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");

for (const reviewSetup of ["complete", "missing migration", "missing constraints"])
test(`multiplayer phases, media permissions, challenges, scoring and cleanup (${reviewSetup})`, async (t) => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to anon,authenticated,service_role;
      create publication supabase_realtime;
      create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text unique,owner_id text,metadata jsonb);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated,service_role;
      grant select,insert,update,delete on storage.objects to authenticated;
    `);
    let advanceBeforeRoundFeedback;
    for (const file of [
      "20261104000100_party_lobbies.sql",
      "20261104000200_multiplayer_games.sql",
      "20261118000100_ai_photo_challenges.sql",
      "20261202000100_game_chat.sql",
      "20261202000100_powerups.sql",
      "20261202000200_prompt_difficulty.sql",
      "20261202000300_review_time.sql",
      "20261203000300_review_ready.sql",
      "20261203000400_more_prompts.sql",
      "20261203000500_skip_review.sql",
      "20261203000600_round_feedback.sql",
      "20261203000700_skip_results.sql",
      "20261203000800_expand_prompt_pools.sql",
      "20261203000900_fun_prompts.sql",
      "20261210000100_party_mode.sql",
    ]) {
      if (file === "20261203000600_round_feedback.sql") {
        advanceBeforeRoundFeedback = (await db.query("select pg_get_functiondef('public.game_advance(uuid,uuid,uuid)'::regprocedure) as definition")).rows[0].definition;
      }
      if (file === "20261202000300_review_time.sql" && reviewSetup === "missing migration") continue;
      if (file === "20261203000300_review_ready.sql" && reviewSetup === "missing constraints") {
        await db.exec("alter table public.party_rooms drop constraint party_rooms_review_seconds_check; alter table private.game_matches drop constraint game_matches_review_seconds_check;");
      }
      await db.exec(
        fs.readFileSync(
          path.join(__dirname, "../../supabase/migrations", file),
          "utf8",
        ),
      );
    }
    const users = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of users)
      await db.query("insert into auth.users values($1)", [id]);
    async function as(user, expression, args = [], role = "authenticated") {
      return db.transaction(async (tx) => {
        await tx.exec(`set local role ${role}`);
        await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [
          user || "",
        ]);
        return (await tx.query(`select ${expression} as value`, args)).rows[0]
          .value;
      });
    }
    const party = (user, room) => as(user, "public.party_snapshot($1)", [room]);
    const advance = (user, state) =>
      as(user, "public.game_advance($1,$2,$3)", [
        state.id,
        state.match.id,
        state.match.round.id,
      ]);
    async function deadline(state) {
      await db.query(
        "update private.game_rounds set deadline=clock_timestamp()-interval '1 second' where id=$1",
        [state.match.round.id],
      );
    }
    async function openSubmission(user, state) {
      await db.query(
        "update private.game_rounds set starts_at=clock_timestamp()-interval '4 seconds',deadline=clock_timestamp()-interval '1 second' where id=$1",
        [state.match.round.id],
      );
      return advance(user, state);
    }
    async function makeRoom(mode, lives = 1, rounds = 1) {
      const room = await as(users[0], "public.party_create($1,'Host')", [mode]);
      const state = await party(users[0], room);
      await as(users[1], "public.party_join($1,'Guest')", [state.code]);
      await as(users[0], "public.party_settings($1,15,$2,$3)", [
        room,
        lives,
        rounds,
      ]);
      await as(users[1], "public.party_ready($1,true,'Guest')", [room]);
      return party(users[0], room);
    }
    async function start(state) {
      return as(users[0], "public.game_start($1,$2,$3)", [
        state.id,
        state.revision,
        randomUUID(),
      ]);
    }
    async function upload(user, state, valid = true) {
      const request = randomUUID();
      const u = await as(user, "public.game_reserve_upload($1,$2)", [
        state.match.round.id,
        request,
      ]);
      await db.query(
        "insert into storage.objects(bucket_id,name,owner_id,metadata) values('game-photos',$1,$2,$3)",
        [
          u.object_path,
          user,
          JSON.stringify({ size: 100, mimetype: "image/jpeg" }),
        ],
      );
      if (valid)
        await as(
          null,
          "public.game_upload_validated($1,10,10)",
          [u.id],
          "service_role",
        );
      return { ...u, request };
    }
    const submit = (user, state, u) =>
      as(user, "public.game_submit($1,$2,$3)", [
        state.match.round.id,
        u.id,
        u.request,
      ]);
    let state, a, b;

    await t.test("the host can switch modes in the same room before starting", async () => {
      const original = await makeRoom("album", 3, 5);
      const changeMode = (user, mode) =>
        as(user, "public.party_set_mode($1,$2)", [original.id, mode]);
      try {
        await assert.rejects(changeMode(users[1], "battle"), /Only the host/);
        await assert.rejects(changeMode(users[0], "unknown"), /valid game mode/);
        await assert.rejects(changeMode(users[0], null), /valid game mode/);
        await assert.rejects(
          as(null, "public.party_set_mode($1,'battle')", [original.id], "anon"),
          /permission denied/,
        );

        const updated = await changeMode(users[0], "battle");
        assert.equal(updated.mode, "battle");
        assert.equal(updated.code, original.code);
        assert.equal(updated.timer, original.timer);
        assert.equal(updated.lives, original.lives);
        assert.equal(updated.rounds, original.rounds);
        assert.equal(updated.revision, original.revision + 1);
        assert.deepEqual(updated.members, original.members.map((member) =>
          member.user_id === original.host_id ? member : { ...member, ready: false },
        ));
        assert.deepEqual(await party(users[1], original.id), updated);
        await assert.rejects(start(original), /lobby changed/);
        await assert.rejects(start(updated), /Everyone must be ready/);

        await as(users[1], "public.party_ready($1,true,'Guest')", [original.id]);
        const readied = await party(users[0], original.id);
        assert.deepEqual(await changeMode(users[0], "battle"), readied);
        const started = await start(readied);
        assert.equal(started.match.mode, "battle");
        await assert.rejects(changeMode(users[0], "live"), /locked during a match/);
      } finally {
        await as(users[1], "public.party_leave($1)", [original.id]);
        await as(users[0], "public.party_leave($1)", [original.id]);
      }
    });

    await t.test("skip review counts every remaining player including spectators", async () => {
      let game = await makeRoom("album", 3);
      await as(users[2], "public.party_join($1,'Third')", [game.code]);
      await as(users[2], "public.party_ready($1,true,'Third')", [game.id]);
      game = await party(users[0], game.id);
      game = await start(game);
      await db.query("update private.game_players set lives=0 where match_id=$1 and user_id=$2", [game.match.id, users[2]]);
      game = await openSubmission(users[0], game);
      const first = await upload(users[0], game);
      game = await submit(users[0], game, first);
      const second = await upload(users[1], game);
      game = await submit(users[1], game, second);
      assert.equal(game.match.round.review_eligible_count, 3);
      game = await as(users[0], "public.game_review_ready($1)", [game.match.round.id]);
      assert.equal(game.match.round.review_ready_count, 1);
      game = await as(users[1], "public.game_review_ready($1)", [game.match.round.id]);
      assert.equal(game.match.round.review_ready_count, 2);
      assert.equal(game.match.round.phase, "review");
      game = await as(users[2], "public.game_review_ready($1)", [game.match.round.id]);
      assert.equal(game.match.round.phase, "countdown");
      assert.equal(game.match.round_number, 2);
      for (const user of users) await as(user, "public.party_leave($1)", [game.id]);
    });

    await t.test("review ends immediately when all players choose the next round", async () => {
      let game = await makeRoom("album", 3);
      await as(users[0], "public.party_review_seconds($1,10)", [game.id]);
      await as(users[1], "public.party_ready($1,true,'Guest')", [game.id]);
      game = await party(users[0], game.id);
      game = await start(game);
      game = await openSubmission(users[0], game);
      const first = await upload(users[0], game);
      game = await submit(users[0], game, first);
      const second = await upload(users[1], game);
      game = await submit(users[1], game, second);
      assert.equal(game.match.round.phase, "review");
      const remaining = Date.parse(game.match.round.deadline) - Date.parse(game.match.server_now);
      assert.ok(remaining > 8000 && remaining <= 10000);
      game = await as(users[0], "public.game_review_ready($1)", [game.match.round.id]);
      assert.equal(game.match.round.phase, "review");
      game = await as(users[1], "public.game_review_ready($1)", [game.match.round.id]);
      assert.equal(game.match.round.phase, "countdown");
      assert.equal(game.match.round_number, 2);
      await as(users[0], "public.party_leave($1)", [game.id]);
      await as(users[1], "public.party_leave($1)", [game.id]);
    });

    await t.test("unanimous skip immediately settles and ignores unfinished AI checks", async () => {
      let game = await makeRoom("album", 3);
      assert.equal(game.review_seconds, 10);
      game = await start(game);
      game = await openSubmission(users[0], game);
      const first = await upload(users[0], game);
      game = await submit(users[0], game, first);
      const second = await upload(users[1], game);
      game = await submit(users[1], game, second);
      assert.equal(game.match.round.phase, "review");
      const entry = game.match.round.entries.find((e) => e.author_id === users[0]);
      const claim = await as(users[1], "public.game_challenge($1,$2)", [game.match.round.id, entry.id]);
      await assert.rejects(as(users[2], "public.game_review_ready($1)", [game.match.round.id]), /Join this room/);
      game = await as(users[0], "public.game_review_ready($1)", [game.match.round.id]);
      assert.equal(game.match.round.review_ready_count, 1);
      assert.equal(game.match.round.review_ready, true);
      game = await as(users[0], "public.game_review_ready($1)", [game.match.round.id]);
      assert.equal(game.match.round.review_ready_count, 1);
      game = await as(users[1], "public.game_review_ready($1)", [game.match.round.id]);
      assert.equal(game.match.round.phase, "countdown");
      assert.equal(game.match.round_number, 2);
      const skipped = (await db.query("select phase, results from private.game_rounds where match_id=$1 and number=1", [game.match.id])).rows[0];
      assert.equal(skipped.phase, "summary");
      assert.equal((await db.query("select status from private.game_photo_reviews where review_id=$1", [claim.review_id])).rows[0].status, "unavailable");
      await as(null, "public.game_review_complete($1,'does_not_match','Mismatch')", [claim.review_id], "service_role");
      game = await party(users[0], game.id);
      assert.equal(skipped.results.find((r) => r.user_id === users[0]).life_lost, 0);
      assert.equal(game.match.players.find((p) => p.user_id === users[0]).lives, 3);
      await as(users[0], "public.party_leave($1)", [game.id]);
      await as(users[1], "public.party_leave($1)", [game.id]);
    });

    await t.test("skipped results finish elimination matches and preserve shielded lives", async () => {
      for (const shielded of [false, true]) {
        let game = await makeRoom("album", 1);
        game = await start(game);
        game = await openSubmission(users[0], game);
        const first = await upload(users[0], game);
        game = await submit(users[0], game, first);
        const second = await upload(users[1], game);
        game = await submit(users[1], game, second);
        if (shielded) await db.query(
          "insert into private.game_powerups(match_id,user_id,powerup,dealt_round,used_round) values($1,$2,'shield',1,1)",
          [game.match.id, users[0]],
        );
        const entry = game.match.round.entries.find((e) => e.author_id === users[0]);
        const claim = await as(users[1], "public.game_challenge($1,$2)", [game.match.round.id, entry.id]);
        await as(null, "public.game_review_complete($1,'does_not_match','Mismatch')", [claim.review_id], "service_role");
        game = await party(users[1], game.id);
        assert.equal(game.match.round.entries.find((e) => e.id === entry.id).shielded, shielded);
        assert.equal(game.match.players.find((p) => p.user_id === users[0]).lives, 1);
        game = await as(users[0], "public.game_review_ready($1)", [game.match.round.id]);
        game = await as(users[1], "public.game_review_ready($1)", [game.match.round.id]);
        assert.equal(game.match.players.find((p) => p.user_id === users[0]).lives, shielded ? 1 : 0);
        assert.equal(game.match.status, shielded ? "active" : "finished");
        if (shielded) assert.equal(game.match.round.phase, "countdown");
        else assert.deepEqual(game.match.winners, [users[1]]);
        await as(users[0], "public.party_leave($1)", [game.id]);
        await as(users[1], "public.party_leave($1)", [game.id]);
      }
    });

    await t.test("final skip bypasses results with older advancement and at the review deadline", async () => {
      const currentAdvance = (await db.query("select pg_get_functiondef('public.game_advance(uuid,uuid,uuid)'::regprocedure) as definition")).rows[0].definition;
      try {
        await db.exec(advanceBeforeRoundFeedback);
        for (const timing of ["review", "deadline", "summary"]) {
          let game = await start(await makeRoom("album", 3));
          game = await openSubmission(users[0], game);
          const first = await upload(users[0], game);
          game = await submit(users[0], game, first);
          const second = await upload(users[1], game);
          game = await submit(users[1], game, second);
          const roundId = game.match.round.id;
          game = await as(users[0], "public.game_review_ready($1)", [roundId]);
          if (timing !== "review") await deadline(game);
          if (timing === "summary") {
            game = await advance(users[0], game);
            assert.equal(game.match.round.phase, "summary");
            const duration = Date.parse(game.match.round.deadline) - Date.parse(game.match.server_now);
            assert.ok(duration > 2000 && duration <= 3000, `Expected 3-second summary, got ${duration}ms`);
          }
          game = await as(users[1], "public.game_review_ready($1)", [roundId]);
          assert.equal(game.match.round.phase, "countdown", timing);
          assert.equal(game.match.round_number, 2);
          assert.ok(game.match.players.every((p) => p.lives === 3));
          const replay = await as(users[1], "public.game_review_ready($1)", [roundId]);
          assert.equal(replay.match.round.id, game.match.round.id);
          assert.equal(replay.match.round_number, 2);
          await as(users[0], "public.party_leave($1)", [game.id]);
          await as(users[1], "public.party_leave($1)", [game.id]);
        }
      } finally {
        await db.exec(currentAdvance);
      }
    });

    await t.test("all-ready host start is atomic and repeatable", async () => {
      state = await makeRoom("album");
      assert.equal(state.review_seconds, 10);
      await assert.rejects(as(users[1], "public.party_review_seconds($1,30)", [state.id]), /Only the host/);
      await assert.rejects(as(users[0], "public.party_review_seconds($1,20)", [state.id]), /valid review time/);
      await as(users[0], "public.party_review_seconds($1,30)", [state.id]);
      state = await party(users[0], state.id);
      assert.equal(state.review_seconds, 30);
      await as(users[1], "public.party_ready($1,true,'Guest')", [state.id]);
      state = await party(users[0], state.id);
      await assert.rejects(
        as(users[1], "public.game_start($1,$2,$3)", [
          state.id,
          state.revision,
          randomUUID(),
        ]),
        /Only the host/,
      );
      await as(users[1], "public.party_ready($1,false,'Guest')", [state.id]);
      state = await party(users[0], state.id);
      await assert.rejects(start(state), /Everyone must be ready/);
      await as(users[1], "public.party_ready($1,true,'Guest')", [state.id]);
      state = await party(users[0], state.id);
      const request = randomUUID();
      state = await as(users[0], "public.game_start($1,$2,$3)", [
        state.id,
        state.revision,
        request,
      ]);
      const again = await as(users[0], "public.game_start($1,$2,$3)", [
        state.id,
        0,
        request,
      ]);
      assert.equal(again.match.id, state.match.id);
      assert.equal(state.match.round.phase, "countdown");
      assert.equal(
        (await party(users[1], state.id)).match.round.prompt,
        state.match.round.prompt,
      );
      await assert.rejects(
        as(users[2], "public.game_snapshot($1)", [state.id]),
        /Join this room/,
      );
      await assert.rejects(
        as(users[0], "public.game_reserve_upload($1,$2)", [
          state.match.round.id,
          randomUUID(),
        ]),
        /deadline/,
      );
    });
    await t.test(
      "uploads are owned, immutable, validated and hidden before reveal",
      async () => {
        state = await openSubmission(users[0], state);
        assert.equal(state.match.round.phase, "submission");
        a = await upload(users[0], state, false);
        await assert.rejects(submit(users[0], state, a), /validation/);
        await assert.rejects(
          as(users[0], "public.game_upload_validated($1,10,10)", [a.id]),
          /permission denied/,
        );
        await as(
          null,
          "public.game_upload_validated($1,10,10)",
          [a.id],
          "service_role",
        );
        await assert.rejects(submit(users[1], state, a), /does not belong/);
        state = await submit(users[0], state, a);
        assert.equal(
          (await party(users[1], state.id)).match.round.entries.length,
          0,
        );
        const entry = state.match.round.entries[0].id;
        assert.deepEqual(
          await as(users[1], "public.game_media_access($1)", [[entry]]),
          [],
        );
        await assert.rejects(
          as(users[1], "(select count(*) from private.game_entries)"),
          /permission denied/,
        );
        b = await upload(users[1], state);
        state = await submit(users[1], state, b);
        assert.equal(state.match.round.phase, "review");
        assert.ok(Date.parse(state.match.round.deadline) - Date.parse(state.match.server_now) > 28000);
        assert.equal(state.match.round.entries.length, 2);
        assert.equal(
          (await submit(users[0], state, a)).match.round.entries.length,
          2,
        );
      },
    );
    await t.test(
      "only a service-verified mismatch rejects once, with one authoritative life deduction",
      async () => {
        const own = state.match.round.entries.find(
          (e) => e.author_id === users[0],
        );
        await assert.rejects(
          as(users[0], "public.game_challenge($1,$2)", [
            state.match.round.id,
            own.id,
          ]),
          /another player/,
        );
        const claim = await as(users[1], "public.game_challenge($1,$2)", [
          state.match.round.id,
          own.id,
        ]);
        const duplicate = await as(users[1], "public.game_challenge($1,$2)", [
          state.match.round.id,
          own.id,
        ]);
        assert.equal(claim.claimed, true);
        assert.equal(duplicate.claimed, false);
        state = await party(users[1], state.id);
        assert.equal(state.match.round.entries.find((e) => e.id === own.id).rejected, false);
        assert.equal(state.match.round.entries.find((e) => e.id === own.id).review_status, "pending");
        await assert.rejects(as(users[1], "public.game_review_complete($1,'does_not_match','Mismatch')", [claim.review_id]), /permission denied/);
        await as(null, "public.game_review_complete($1,'does_not_match','Clear mismatch')", [claim.review_id], "service_role");
        await as(null, "public.game_review_complete($1,'matches','Changed verdict')", [claim.review_id], "service_role");
        state = await party(users[1], state.id);
        assert.equal(state.match.round.entries.find((e) => e.id === own.id).rejected, true);
        assert.equal(
          state.match.players.find((p) => p.user_id === users[0]).lives,
          1,
          "life loss happens once at settlement",
        );
        await deadline(state);
        state = await advance(users[0], state);
        assert.equal(state.match.round.phase, "summary");
        assert.ok(Date.parse(state.match.round.deadline) - Date.parse(state.match.server_now) <= 3000);
        assert.equal(
          state.match.players.find((p) => p.user_id === users[0]).lives,
          0,
        );
        const twice = await advance(users[1], state);
        assert.equal(
          twice.match.players.find((p) => p.user_id === users[0]).lives,
          0,
        );
        await deadline(state);
        state = await advance(users[1], state);
        assert.equal(state.match.status, "finished");
        assert.deepEqual(state.match.winners, [users[1]]);
        assert.ok(state.match.media_expires_at);
        assert.equal(
          (await as(users[1], "public.party_current()")).match.id,
          state.match.id,
        );
      },
    );
    await t.test(
      "rematch preserves history, resets readiness and uses a new match ID",
      async () => {
        const old = state.match.id;
        state = await as(users[0], "public.game_rematch($1,$2)", [
          state.id,
          old,
        ]);
        assert.equal(state.match, null);
        assert.equal(
          state.members.every((m) => !m.ready),
          true,
        );
        await as(users[0], "public.party_ready($1,true,'Host')", [state.id]);
        await as(users[1], "public.party_ready($1,true,'Guest')", [state.id]);
        state = await start(await party(users[0], state.id));
        assert.notEqual(state.match.id, old);
        assert.equal(
          (
            await db.query(
              "select status from private.game_matches where id=$1",
              [old],
            )
          ).rows[0].status,
          "finished",
        );
        await as(users[0], "public.party_leave($1)", [state.id]);
        const remaining = await party(users[1], state.id);
        assert.equal(remaining.host_id, users[1]);
        assert.equal(remaining.match.status, "finished");
        await as(users[1], "public.party_leave($1)", [state.id]);
      },
    );
    await t.test(
      "Battle conceals authors, blocks self/duplicate votes and settles ties",
      async () => {
        state = await openSubmission(
          users[0],
          await start(await makeRoom("battle")),
        );
        a = await upload(users[0], state);
        state = await submit(users[0], state, a);
        b = await upload(users[1], state);
        state = await submit(users[1], state, b);
        state = await party(users[0], state.id);
        assert.equal(state.match.round.phase, "voting");
        assert.ok(
          state.match.round.entries.every(
            (e) => e.author_id === null && e.author_name === null,
          ),
        );
        const mine = state.match.round.entries.find((e) => e.is_mine),
          other = state.match.round.entries.find((e) => !e.is_mine);
        await assert.rejects(
          as(users[0], "public.game_vote($1,$2)", [
            state.match.round.id,
            mine.id,
          ]),
          /another player/,
        );
        await as(users[0], "public.game_vote($1,$2)", [
          state.match.round.id,
          other.id,
        ]);
        await assert.rejects(
          as(users[0], "public.game_vote($1,$2)", [
            state.match.round.id,
            mine.id,
          ]),
          /already voted/,
        );
        state = await as(users[1], "public.game_vote($1,$2)", [
          state.match.round.id,
          mine.id,
        ]);
        assert.equal(state.match.round.phase, "summary");
        assert.ok(Date.parse(state.match.round.deadline) - Date.parse(state.match.server_now) <= 3000);
        assert.ok(state.match.players.every((p) => p.score === 1));
        await deadline(state);
        state = await advance(users[0], state);
        assert.equal(state.match.outcome, "shared");
        assert.equal(state.match.winners.length, 2);
        await as(users[0], "public.party_leave($1)", [state.id]);
        await as(users[1], "public.party_leave($1)", [state.id]);
      },
    );
    await t.test("matches, uncertain, unavailable and late reviews preserve lives", async () => {
      for (const verdict of ["matches", "uncertain", "unavailable", "late", "abandoned"]) {
        state = await openSubmission(users[0], await start(await makeRoom("album")));
        a = await upload(users[0], state);
        state = await submit(users[0], state, a);
        b = await upload(users[1], state);
        state = await submit(users[1], state, b);
        const target = state.match.round.entries.find((e) => e.author_id === users[0]);
        await assert.rejects(as(users[2], "public.game_challenge($1,$2)", [state.match.round.id, target.id]), /Join this room/);
        const claim = await as(users[1], "public.game_challenge($1,$2)", [state.match.round.id, target.id]);
        if (verdict === "late" || verdict === "abandoned") {
          await deadline(state);
          state = await advance(users[0], state);
        }
        if (verdict !== "abandoned") {
          await as(null, "public.game_review_complete($1,$2,'Review evidence')", [claim.review_id, verdict === "late" ? "does_not_match" : verdict], "service_role");
        }
        state = await party(users[0], state.id);
        assert.equal(state.match.round.entries.find((e) => e.id === target.id).rejected, false);
        if (verdict === "late" || verdict === "abandoned") {
          assert.equal(state.match.round.entries.find((e) => e.id === target.id).review_status, "unavailable");
        }
        if (state.match.round.phase !== "summary") {
          await deadline(state);
          state = await advance(users[0], state);
        }
        assert.ok(state.match.players.every((p) => p.lives === 1));
        await as(users[0], "public.party_leave($1)", [state.id]);
        await as(users[1], "public.party_leave($1)", [state.id]);
      }
    });
    await t.test(
      "simultaneous misses cause a draw, not double penalties",
      async () => {
        state = await openSubmission(
          users[0],
          await start(await makeRoom("album")),
        );
        await deadline(state);
        state = await advance(users[0], state);
        assert.equal(state.match.round.phase, "summary");
        assert.ok(Date.parse(state.match.round.deadline) - Date.parse(state.match.server_now) <= 3000);
        assert.ok(state.match.players.every((p) => p.lives === 0));
        await deadline(state);
        state = await advance(users[1], state);
        assert.equal(state.match.outcome, "draw");
        assert.deepEqual(state.match.winners, []);
        await as(users[0], "public.party_leave($1)", [state.id]);
        await as(users[1], "public.party_leave($1)", [state.id]);
      },
    );
    await t.test(
      "active players can send chat, members can read it, and outsiders cannot",
      async () => {
        state = await start(await makeRoom("album"));
        const body = await as(
          users[0],
          "(public.game_chat_send($1,$2,$3)).body",
          [state.id, state.match.id, "  Hello crew  "],
        );
        const author = await as(
          users[0],
          "(public.game_chat_send($1,$2,$3)).display_name",
          [state.id, state.match.id, "Second message"],
        );
        assert.equal(body, "Hello crew");
        assert.equal(author, "Host");
        assert.equal(
          await as(
            users[1],
            "(select count(*) from public.game_chat_messages where match_id=$1)",
            [state.match.id],
          ),
          2,
        );
        assert.equal(
          await as(
            users[2],
            "(select count(*) from public.game_chat_messages where match_id=$1)",
            [state.match.id],
          ),
          0,
        );
        await assert.rejects(
          as(users[2], "public.game_chat_send($1,$2,$3)", [
            state.id,
            state.match.id,
            "Intruder message",
          ]),
          /Join this room/,
        );
        await assert.rejects(
          as(users[0], "public.game_chat_send($1,$2,$3)", [
            state.id,
            state.match.id,
            " ",
          ]),
          /between 1 and 200 characters/,
        );
        await as(users[0], "public.party_leave($1)", [state.id]);
        await as(users[1], "public.party_leave($1)", [state.id]);
      },
    );
    await t.test(
      "cleanup claims only due objects, requires server credentials, and retries failures",
      async () => {
        const token = (
          await db.query(
            "select value from private.game_config where key='cleanup_token'",
          )
        ).rows[0].value;
        await assert.rejects(
          as(users[0], "public.game_cleanup_claim($1,100)", [token]),
          /permission denied/,
        );
        await assert.rejects(
          as(
            null,
            "public.game_cleanup_claim('wrong',100)",
            [],
            "service_role",
          ),
          /authorization/,
        );
        assert.deepEqual(
          await as(
            null,
            "public.game_cleanup_claim($1,100)",
            [token],
            "service_role",
          ),
          [],
        );
        await db.exec(
          "update private.game_cleanup set due_at=clock_timestamp()-interval '1 second'",
        );
        const claimed = await as(
          null,
          "public.game_cleanup_claim($1,100)",
          [token],
          "service_role",
        );
        assert.ok(claimed.length >= 4);
        assert.deepEqual(
          await as(
            null,
            "public.game_cleanup_claim($1,100)",
            [token],
            "service_role",
          ),
          [],
        );
        await as(
          null,
          "public.game_cleanup_complete($1,$2,'network failure')",
          [token, claimed[0]],
          "service_role",
        );
        const row = (
          await db.query(
            "select * from private.game_cleanup where object_path=$1",
            [claimed[0]],
          )
        ).rows[0];
        assert.equal(row.completed_at, null);
        assert.equal(row.attempts, 1);
        assert.equal(row.last_error, "network failure");
        await as(
          null,
          "public.game_cleanup_complete($1,$2,null)",
          [token, claimed[1]],
          "service_role",
        );
        assert.ok(
          (
            await db.query(
              "select completed_at from private.game_cleanup where object_path=$1",
              [claimed[1]],
            )
          ).rows[0].completed_at,
        );
      },
    );
  } finally {
    await db.close();
  }
});
