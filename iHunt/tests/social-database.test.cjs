/* global __dirname */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");

test("profiles, friend requests, and party invitations use the secure RPC flow", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated, service_role;
      create publication supabase_realtime;
    `);
    for (const file of [
      "20261104000100_party_lobbies.sql",
      "20261202000300_friends_and_party_invites.sql",
      "20261203000100_friend_remove.sql",
    ]) {
      await db.exec(
        fs.readFileSync(
          path.join(__dirname, "../../supabase/migrations", file),
          "utf8",
        ),
      );
    }

    const [alice, bob, outsider] = [randomUUID(), randomUUID(), randomUUID()];
    for (const user of [alice, bob, outsider]) {
      await db.query("insert into auth.users values ($1)", [user]);
    }

    async function as(user, expression, args = []) {
      return db.transaction(async (tx) => {
        await tx.exec("set local role authenticated");
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [
          user,
        ]);
        return (await tx.query(`select ${expression} as value`, args)).rows[0]
          .value;
      });
    }

    const aliceProfile = await as(alice, "public.profile_ensure($1,$2)", [
      null,
      "Alice",
    ]);
    const bobProfile = await as(bob, "public.profile_ensure($1,$2)", [
      null,
      "Bob",
    ]);
    await as(outsider, "public.profile_ensure($1,$2)", [null, "Outside"]);
    assert.equal(aliceProfile.username, "alice");
    assert.equal(bobProfile.username, "bob");

    const search = await as(alice, "public.profile_search($1)", ["bob"]);
    assert.equal(search[0].username, "bob");
    assert.equal(search[0].relationship, "none");

    const request = await as(alice, "public.friend_request_create($1)", [
      "bob",
    ]);
    const bobRequests = await as(bob, "public.friend_request_list()");
    assert.equal(bobRequests.incoming[0].username, "alice");
    await as(bob, "public.friend_request_respond($1,$2)", [request.id, true]);

    const friends = await as(alice, "public.friend_request_list()");
    assert.equal(friends.friends[0].username, "bob");

    const room = await as(alice, "public.party_create($1,$2)", [
      "album",
      "Alice",
    ]);
    const invite = await as(alice, "public.party_invite_create($1,$2)", [
      room,
      "bob",
    ]);
    const invites = await as(bob, "public.party_invites_current()");
    assert.equal(invites.length, 1);
    assert.equal(invites[0].inviter_username, "alice");

    await as(bob, "public.party_invite_respond($1,$2,$3)", [
      invite.id,
      true,
      "Bob",
    ]);
    const roomSnapshot = await as(alice, "public.party_snapshot($1)", [room]);
    assert.equal(roomSnapshot.members.length, 2);

    await assert.rejects(
      as(outsider, "public.party_invite_create($1,$2)", [room, "bob"]),
      /Join the room before inviting friends/,
    );

    await as(alice, "public.friend_remove($1)", [bob]);
    const afterRemove = await as(alice, "public.friend_request_list()");
    assert.deepEqual(afterRemove.friends, []);
    const searchAfterRemove = await as(alice, "public.profile_search($1)", [
      "bob",
    ]);
    assert.equal(searchAfterRemove[0].relationship, "none");
  } finally {
    await db.close();
  }
});
