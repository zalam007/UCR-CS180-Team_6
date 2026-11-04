-- Real guest lobbies only. Multiplayer rounds and photo uploads are a later migration.
create schema if not exists private;

create table public.party_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-F0-9]{6}$'),
  created_by uuid not null references auth.users(id),
  host_id uuid not null references auth.users(id),
  mode text not null check (mode in ('album', 'live', 'battle')),
  status text not null default 'lobby' check (status in ('lobby', 'closed')),
  timer integer not null default 30 check (timer in (15, 30, 60)),
  lives integer not null default 3 check (lives in (1, 3, 5)),
  rounds integer not null default 5 check (rounds in (1, 3, 5)),
  revision bigint not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);

create table public.party_members (
  room_id uuid not null references public.party_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 24),
  ready boolean not null default false,
  joined_at timestamptz not null default clock_timestamp(),
  primary key (room_id, user_id),
  unique (user_id) -- One current party per identity; clients cannot race into two rooms.
);
create index party_rooms_created_by on public.party_rooms(created_by, created_at);

alter table public.party_rooms enable row level security;
alter table public.party_members enable row level security;
revoke all on public.party_rooms, public.party_members from anon, authenticated;
grant select on public.party_rooms, public.party_members to authenticated;

-- Avoid recursive membership policies. No caller-supplied identity is trusted.
create function private.party_is_member(p_room_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.party_members
    where room_id = p_room_id and user_id = (select auth.uid())
  );
$$;
revoke all on function private.party_is_member(uuid) from public;
grant usage on schema private to authenticated;
grant execute on function private.party_is_member(uuid) to authenticated;

create policy "Members can read their room" on public.party_rooms
for select to authenticated using (private.party_is_member(id));
create policy "Members can read their crew" on public.party_members
for select to authenticated using (private.party_is_member(room_id));

create function public.party_snapshot(p_room_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_room public.party_rooms;
begin
  if auth.uid() is null or not private.party_is_member(p_room_id) then
    raise exception 'You are no longer a member of this room.';
  end if;
  select * into v_room from public.party_rooms where id = p_room_id;
  if v_room.status <> 'lobby' or v_room.expires_at <= now() then
    raise exception 'This room has expired. Leave it and create a new room.';
  end if;
  return to_jsonb(v_room) || jsonb_build_object('members', (
    select coalesce(jsonb_agg(to_jsonb(m) order by m.joined_at, m.user_id), '[]'::jsonb)
    from public.party_members m where m.room_id = p_room_id
  ));
end;
$$;

create function public.party_current() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_room_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in as a guest first.'; end if;
  select room_id into v_room_id from public.party_members where user_id = auth.uid();
  if v_room_id is null then return null; end if;
  -- Return expired rooms as well, so their member can explicitly leave them.
  return (select to_jsonb(r) || jsonb_build_object('members', (
    select jsonb_agg(to_jsonb(m) order by m.joined_at, m.user_id)
    from public.party_members m where m.room_id = r.id
  )) from public.party_rooms r where r.id = v_room_id);
end;
$$;

create function public.party_create(p_mode text, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_code text; v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in as a guest first.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
  if exists (select 1 from public.party_members where user_id = v_uid) then
    raise exception 'Leave your current room before creating another.';
  end if;
  if p_mode is null or p_mode not in ('album', 'live', 'battle') then
    raise exception 'Choose a valid game mode.';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 24 then
    raise exception 'Use a display name between 1 and 24 characters.';
  end if;
  if (select count(*) from public.party_rooms
      where created_by = v_uid and created_at > now() - interval '24 hours') >= 30 then
    raise exception 'Room creation limit reached. Try again tomorrow.';
  end if;
  for attempt in 1..10 loop
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    insert into public.party_rooms(code, created_by, host_id, mode, timer)
    values (v_code, v_uid, v_uid, p_mode, case when p_mode = 'album' then 30 else 60 end)
    on conflict (code) do nothing returning id into v_id;
    exit when v_id is not null;
  end loop;
  if v_id is null then raise exception 'Could not create a code. Please retry.'; end if;
  insert into public.party_members(room_id, user_id, display_name, ready)
  values (v_id, v_uid, btrim(p_name), true);
  return v_id;
end;
$$;

create function public.party_join(p_code text, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_room public.party_rooms; v_uid uuid := auth.uid(); v_current uuid;
begin
  if v_uid is null then raise exception 'Sign in as a guest first.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
  if p_name is null or char_length(btrim(p_name)) not between 1 and 24 then
    raise exception 'Use a display name between 1 and 24 characters.';
  end if;
  -- Serialize joins, leaves and settings on the room row to enforce capacity.
  select * into v_room from public.party_rooms
  where code = upper(btrim(p_code)) for update;
  if not found or v_room.status <> 'lobby' or v_room.expires_at <= now() then
    raise exception 'Room not found or expired. Check the code with your host.';
  end if;
  select room_id into v_current from public.party_members where user_id = v_uid;
  if v_current = v_room.id then return v_current; end if;
  if v_current is not null then raise exception 'Leave your current room before joining another.'; end if;
  if (select count(*) from public.party_members where room_id = v_room.id) >= 8 then
    raise exception 'This room is full (8 players).';
  end if;
  insert into public.party_members(room_id, user_id, display_name)
  values (v_room.id, v_uid, btrim(p_name));
  update public.party_rooms set revision = revision + 1 where id = v_room.id;
  return v_room.id;
end;
$$;

create function public.party_settings(p_room_id uuid, p_timer integer, p_lives integer, p_rounds integer)
returns void language plpgsql security definer set search_path = '' as $$
declare v_room public.party_rooms;
begin
  select * into v_room from public.party_rooms where id = p_room_id for update;
  if auth.uid() is null or v_room.host_id is distinct from auth.uid()
    or not private.party_is_member(p_room_id) then
    raise exception 'Only the host can change settings.';
  end if;
  if v_room.status <> 'lobby' or v_room.expires_at <= now() then raise exception 'This room has expired.'; end if;
  if p_timer is null or p_lives is null or p_rounds is null
    or p_timer not in (15,30,60) or p_lives not in (1,3,5) or p_rounds not in (1,3,5) then
    raise exception 'Choose valid game settings.';
  end if;
  update public.party_rooms set timer = p_timer, lives = p_lives, rounds = p_rounds,
    revision = revision + 1 where id = p_room_id;
end;
$$;

create function public.party_ready(p_room_id uuid, p_ready boolean, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_room public.party_rooms;
begin
  select * into v_room from public.party_rooms where id = p_room_id for update;
  if auth.uid() is null or not private.party_is_member(p_room_id) then
    raise exception 'Join this room first.';
  end if;
  if v_room.status <> 'lobby' or v_room.expires_at <= now() then raise exception 'This room has expired.'; end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 24 or p_ready is null then
    raise exception 'Use a display name between 1 and 24 characters.';
  end if;
  update public.party_members set ready = p_ready, display_name = btrim(p_name)
  where room_id = p_room_id and user_id = auth.uid();
  update public.party_rooms set revision = revision + 1 where id = p_room_id;
end;
$$;

create function public.party_leave(p_room_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_room public.party_rooms; v_next uuid;
begin
  -- Explicit leaving works even for an expired room. Closing a tab is not leaving.
  select * into v_room from public.party_rooms where id = p_room_id for update;
  if auth.uid() is null or not private.party_is_member(p_room_id) then return; end if;
  delete from public.party_members where room_id = p_room_id and user_id = auth.uid();
  select user_id into v_next from public.party_members
  where room_id = p_room_id order by joined_at, user_id limit 1;
  update public.party_rooms set
    status = case when v_next is null then 'closed' else status end,
    host_id = case when host_id = auth.uid() then coalesce(v_next, host_id) else host_id end,
    revision = revision + 1 where id = p_room_id;
end;
$$;

revoke all on function public.party_snapshot(uuid), public.party_current(),
  public.party_create(text,text), public.party_join(text,text),
  public.party_settings(uuid,integer,integer,integer), public.party_ready(uuid,boolean,text),
  public.party_leave(uuid) from public, anon;
grant execute on function public.party_snapshot(uuid), public.party_current(),
  public.party_create(text,text), public.party_join(text,text),
  public.party_settings(uuid,integer,integer,integer), public.party_ready(uuid,boolean,text),
  public.party_leave(uuid) to authenticated;

-- One event stream covers membership and settings without exposing all rooms.
alter publication supabase_realtime add table public.party_rooms;
