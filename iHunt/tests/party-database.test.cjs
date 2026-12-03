/* global __dirname */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");

test("party migration enforces room membership and permissions in PostgreSQL", async (t) => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated;
      create publication supabase_realtime;
    `);
    const migration = fs.readFileSync(
      path.join(
        __dirname,
        "../../supabase/migrations/20261104000100_party_lobbies.sql",
      ),
      "utf8",
    );
    await db.exec(migration);
    const users = Array.from({ length: 12 }, randomUUID);
    for (const user of users)
      await db.query("insert into auth.users values ($1)", [user]);
    async function as(user, sql, params = []) {
      return db.transaction(async (tx) => {
        await tx.exec("set local role authenticated");
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [
          user,
        ]);
        return (await tx.query(sql, params)).rows;
      });
    }
    const rpc = async (user, sql, args) =>
      (await as(user, `select ${sql} as value`, args))[0].value;
    const snap = (user, id) => rpc(user, "public.party_snapshot($1)", [id]);
    let room;
    let code;

    await t.test(
      "guests create a room and only see their own membership",
      async () => {
        assert.equal(await rpc(users[0], "public.party_current()"), null);
        room = await rpc(users[0], "public.party_create($1,$2)", [
          "album",
          "Host",
        ]);
        const state = await snap(users[0], room);
        code = state.code;
        assert.match(code, /^[A-F0-9]{6}$/);
        assert.equal(state.host_id, users[0]);
        assert.equal(state.members.length, 1);
        assert.equal(state.timer, 30);
        assert.deepEqual(
          await as(users[1], "select * from public.party_rooms"),
          [],
        );
        assert.deepEqual(
          await as(users[1], "select * from public.party_members"),
          [],
        );
        await assert.rejects(snap(users[1], room), /no longer a member/);
        await assert.rejects(
          as(users[1], "update public.party_rooms set timer=15"),
          /permission denied/,
        );
        await assert.rejects(
          as(
            users[1],
            "insert into public.party_members(room_id,user_id,display_name) values ($1,$2,'Bypass')",
            [room, users[1]],
          ),
          /permission denied/,
        );
      },
    );
    await t.test(
      "duplicate creation, invalid names/modes, invalid codes and unauthenticated calls are rejected",
      async () => {
        await assert.rejects(
          rpc(users[0], "public.party_create($1,$2)", ["live", "Host"]),
          /Leave your current room/,
        );
        await assert.rejects(
          rpc(users[1], "public.party_create($1,$2)", ["invalid", "Guest"]),
          /valid game mode/,
        );
        await assert.rejects(
          rpc(users[1], "public.party_create($1,$2)", ["album", " "]),
          /display name/,
        );
        await assert.rejects(
          rpc(users[1], "public.party_join($1,$2)", ["WRONG!", "Guest"]),
          /Room not found/,
        );
        await assert.rejects(
          db.transaction(async (tx) => {
            await tx.exec("set local role anon");
            await tx.query("select public.party_create('album','Bypass')");
          }),
          /permission denied/,
        );
      },
    );
    await t.test(
      "joining is case-insensitive and idempotent, with refresh recovery",
      async () => {
        assert.equal(
          await rpc(users[1], "public.party_join($1,$2)", [
            code.toLowerCase(),
            "Guest",
          ]),
          room,
        );
        assert.equal(
          await rpc(users[1], "public.party_join($1,$2)", [code, "Guest"]),
          room,
        );
        assert.equal((await snap(users[0], room)).members.length, 2);
        assert.equal((await snap(users[0], room)).members.find((m) => m.user_id === users[1]).ready, false);
        assert.equal((await rpc(users[1], "public.party_current()")).id, room);
        const otherRoom = await rpc(users[2], "public.party_create($1,$2)", [
          "battle",
          "Other Host",
        ]);
        const otherCode = (await snap(users[2], otherRoom)).code;
        assert.notEqual(otherCode, code);
        await assert.rejects(
          rpc(users[1], "public.party_join($1,$2)", [otherCode, "Guest"]),
          /Leave your current room/,
        );
      },
    );
    await t.test(
      "only the host changes validated settings; members update only themselves",
      async () => {
        await assert.rejects(
          rpc(users[1], "public.party_settings($1,15,1,3)", [room]),
          /Only the host/,
        );
        await assert.rejects(
          rpc(users[0], "public.party_settings($1,999,1,3)", [room]),
          /valid game settings/,
        );
        await rpc(users[0], "public.party_settings($1,15,1,3)", [room]);
        assert.equal((await snap(users[1], room)).timer, 15);
        await rpc(users[1], "public.party_ready($1,true,'Renamed')", [room]);
        const member = (await snap(users[0], room)).members.find(
          (m) => m.user_id === users[1],
        );
        assert.equal(member.display_name, "Renamed");
        assert.equal(member.ready, true);
        await assert.rejects(
          rpc(users[3], "public.party_ready($1,true,'Intruder')", [room]),
          /Join this room/,
        );
        assert.ok((await snap(users[0], room)).revision >= 3);
      },
    );
    await t.test(
      "eight-player capacity is enforced, including competing last-slot joins",
      async () => {
        for (let i = 3; i < 8; i++)
          await rpc(users[i], "public.party_join($1,$2)", [code, `Guest ${i}`]);
        const attempts = await Promise.allSettled([
          rpc(users[8], "public.party_join($1,'Last A')", [code]),
          rpc(users[9], "public.party_join($1,'Last B')", [code]),
        ]);
        assert.equal(
          attempts.filter((r) => r.status === "fulfilled").length,
          1,
        );
        assert.match(
          attempts.find((r) => r.status === "rejected").reason.message,
          /room is full/,
        );
        assert.equal((await snap(users[0], room)).members.length, 8);
      },
    );
    await t.test(
      "leaving transfers host and revokes the former member's access",
      async () => {
        await rpc(users[0], "public.party_leave($1)", [room]);
        assert.equal((await snap(users[1], room)).host_id, users[1]);
        assert.equal(await rpc(users[0], "public.party_current()"), null);
        assert.deepEqual(
          await as(users[0], "select * from public.party_rooms"),
          [],
        );
        await assert.rejects(snap(users[0], room), /no longer a member/);
        await rpc(users[1], "public.party_settings($1,60,3,5)", [room]);
      },
    );
    await t.test(
      "expired rooms reject joins/settings but allow recovery and leaving",
      async () => {
        await db.query(
          "update public.party_rooms set expires_at=now()-interval '1 minute' where id=$1",
          [room],
        );
        await assert.rejects(snap(users[1], room), /expired/);
        await assert.rejects(
          rpc(users[10], "public.party_join($1,'Late')", [code]),
          /expired/,
        );
        await assert.rejects(
          rpc(users[1], "public.party_settings($1,60,3,5)", [room]),
          /expired/,
        );
        assert.equal((await rpc(users[1], "public.party_current()")).id, room);
        for (const user of users)
          await rpc(user, "public.party_leave($1)", [room]);
        const status = (
          await db.query("select status from public.party_rooms where id=$1", [
            room,
          ])
        ).rows[0].status;
        assert.equal(status, "closed");
        await assert.rejects(
          rpc(users[0], "public.party_join($1,'Again')", [code]),
          /expired/,
        );
      },
    );
    await t.test(
      "only the room table is published for realtime updates",
      async () => {
        const published = await db.query(
          "select tablename from pg_publication_tables where pubname='supabase_realtime'",
        );
        assert.deepEqual(
          published.rows.map((r) => r.tablename),
          ["party_rooms"],
        );
      },
    );
  } finally {
    await db.close();
  }
});
