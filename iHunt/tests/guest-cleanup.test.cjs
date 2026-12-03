/* global __dirname */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { randomUUID } = require("node:crypto");
test("guest cleanup protects accounts, active games, storage and history", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated;
      create schema auth; create schema private; create schema storage; create schema cron;
      create function cron.schedule(text,text,text) returns integer language sql as $$ select 1 $$;
      create table auth.users(id uuid primary key, is_anonymous boolean, created_at timestamptz, email text, email_change text, phone text, phone_change text);
      create table public.party_rooms(id uuid primary key, created_by uuid not null references auth.users(id), host_id uuid not null references auth.users(id), status text, expires_at timestamptz);
      create table public.party_members(room_id uuid references public.party_rooms(id), user_id uuid references auth.users(id) on delete cascade);
      create table private.game_matches(id uuid primary key, room_id uuid references public.party_rooms(id), status text);
      create table storage.objects(owner_id text);`);
    const migration = fs.readFileSync(path.join(__dirname,"../../supabase/migrations/20261203000200_guest_cleanup.sql"),"utf8").replace("create extension if not exists pg_cron with schema pg_catalog;", "");
    await db.exec(migration);
    const [old,fresh,registered,pending,stored,active,host,expired] = Array.from({length:8}, randomUUID);
    for (const id of [old,fresh,registered,pending,stored,active,host,expired]) await db.query("insert into auth.users(id,is_anonymous,created_at) values($1,true,now()-interval '2 days')", [id]);
    await db.query("update auth.users set created_at=now() where id=$1",[fresh]);
    await db.query("update auth.users set is_anonymous=false,email='user@example.com' where id=$1",[registered]);
    await db.query("update auth.users set email_change='pending@example.com' where id=$1",[pending]);
    await db.query("insert into storage.objects values($1)",[stored]);
    const activeRoom=randomUUID(), expiredRoom=randomUUID(), match=randomUUID();
    await db.query("insert into public.party_rooms values($1,$2,$2,'lobby',now()+interval '1 hour'),($3,$4,$4,'finished',now()-interval '1 hour')",[activeRoom,host,expiredRoom,expired]);
    await db.query("insert into public.party_members values($1,$2)",[activeRoom,active]);
    await db.query("insert into private.game_matches values($1,$2,'finished')",[match,expiredRoom]);
    assert.equal((await db.query("select private.cleanup_expired_guests() as n")).rows[0].n,2);
    const users=(await db.query("select id from auth.users")).rows.map(row=>row.id);
    for (const id of [fresh,registered,pending,stored,active,host]) assert.ok(users.includes(id));
    for (const id of [old,expired]) assert.ok(!users.includes(id));
    const room=(await db.query("select created_by,host_id from public.party_rooms where id=$1",[expiredRoom])).rows[0];
    assert.equal(room.created_by,null); assert.equal(room.host_id,null);
    assert.equal((await db.query("select count(*)::int as n from private.game_matches where id=$1",[match])).rows[0].n,1);
    await assert.rejects(db.exec("set role authenticated; select private.cleanup_expired_guests();"),/permission denied/);
  } finally { await db.close(); }
});
