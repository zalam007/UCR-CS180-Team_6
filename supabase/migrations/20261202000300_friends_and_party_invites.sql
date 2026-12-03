-- Persistent profiles, friend requests, and invitations to real party rooms.
-- The client only calls the security-definer functions below; table access stays
-- private so callers cannot enumerate accounts or forge invitations.

create table public.player_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 24),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index player_profiles_display_name on public.player_profiles(lower(display_name));

create table public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (requester_id, recipient_id),
  check (requester_id <> recipient_id)
);

create index friend_requests_recipient_status
  on public.friend_requests(recipient_id, status, created_at desc);
create index friend_requests_requester_status
  on public.friend_requests(requester_id, status, created_at desc);

create table public.party_invites (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.party_rooms(id) on delete cascade,
  inviter_id uuid not null references auth.users(id) on delete cascade,
  invitee_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  expires_at timestamptz not null,
  unique (room_id, invitee_id),
  check (inviter_id <> invitee_id)
);

create index party_invites_recipient_status
  on public.party_invites(invitee_id, status, created_at desc);

alter table public.player_profiles enable row level security;
alter table public.friend_requests enable row level security;
alter table public.party_invites enable row level security;
revoke all on public.player_profiles, public.friend_requests, public.party_invites from anon, authenticated;

create or replace function private.are_friends(p_left uuid, p_right uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.friend_requests
    where status = 'accepted'
      and (
        (requester_id = p_left and recipient_id = p_right)
        or (requester_id = p_right and recipient_id = p_left)
      )
  );
$$;

revoke all on function private.are_friends(uuid, uuid) from public;

create or replace function public.profile_ensure(
  p_username text default null,
  p_display_name text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.player_profiles;
  v_name text;
  v_username text;
  v_seed text;
  v_suffix text := substr(replace(v_uid::text, '-', ''), 1, 8);
begin
  if v_uid is null then raise exception 'Sign in before creating a profile.'; end if;

  select * into v_profile
  from public.player_profiles
  where user_id = v_uid
  for update;

  v_name := btrim(coalesce(nullif(btrim(p_display_name), ''), v_profile.display_name,
    'Explorer ' || substr(replace(v_uid::text, '-', ''), 1, 4)));
  if char_length(v_name) not between 1 and 24 then
    raise exception 'Use a display name between 1 and 24 characters.';
  end if;

  if v_profile.user_id is null then
    v_seed := lower(regexp_replace(
      coalesce(nullif(btrim(p_username), ''), v_name),
      '[^a-zA-Z0-9_]', '', 'g'
    ));
    if char_length(v_seed) < 3 then v_seed := 'explorer_' || v_suffix; end if;
    v_username := left(v_seed, 24);
    if v_username !~ '^[a-z0-9_]{3,24}$' then
      v_username := 'explorer_' || v_suffix;
    end if;
    if exists (select 1 from public.player_profiles where username = v_username) then
      v_username := 'explorer_' || v_suffix;
    end if;
    insert into public.player_profiles(user_id, username, display_name)
    values (v_uid, v_username, v_name);
  else
    v_username := v_profile.username;
    update public.player_profiles
    set display_name = v_name, updated_at = now()
    where user_id = v_uid;
  end if;

  return jsonb_build_object(
    'user_id', v_uid,
    'username', v_username,
    'display_name', v_name
  );
end;
$$;

create or replace function public.profile_search(p_query text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_query text := lower(btrim(coalesce(p_query, '')));
  v_result jsonb;
begin
  if v_uid is null then raise exception 'Sign in before searching for friends.'; end if;
  if char_length(v_query) < 2 then return '[]'::jsonb; end if;

  select coalesce(jsonb_agg(to_jsonb(matches)), '[]'::jsonb)
  into v_result
  from (
    select
      p.user_id,
      p.username,
      p.display_name,
      case
        when private.are_friends(v_uid, p.user_id) then 'friends'
        when exists (
          select 1 from public.friend_requests f
          where f.requester_id = v_uid and f.recipient_id = p.user_id and f.status = 'pending'
        ) then 'outgoing'
        when exists (
          select 1 from public.friend_requests f
          where f.requester_id = p.user_id and f.recipient_id = v_uid and f.status = 'pending'
        ) then 'incoming'
        else 'none'
      end as relationship
    from public.player_profiles p
    where p.user_id <> v_uid
      and (p.username like '%' || v_query || '%' or lower(p.display_name) like '%' || v_query || '%')
    order by p.username
    limit 20
  ) matches;
  return v_result;
end;
$$;

create or replace function public.friend_request_list()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in before loading friends.'; end if;

  return jsonb_build_object(
    'friends', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', p.user_id,
        'username', p.username,
        'display_name', p.display_name
      ) order by p.display_name, p.username)
      from public.player_profiles p
      where p.user_id <> v_uid and private.are_friends(v_uid, p.user_id)
    ), '[]'::jsonb),
    'incoming', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id,
        'user_id', p.user_id,
        'username', p.username,
        'display_name', p.display_name,
        'created_at', f.created_at
      ) order by f.created_at desc)
      from public.friend_requests f
      join public.player_profiles p on p.user_id = f.requester_id
      where f.recipient_id = v_uid and f.status = 'pending'
    ), '[]'::jsonb),
    'outgoing', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id,
        'user_id', p.user_id,
        'username', p.username,
        'display_name', p.display_name,
        'created_at', f.created_at
      ) order by f.created_at desc)
      from public.friend_requests f
      join public.player_profiles p on p.user_id = f.recipient_id
      where f.requester_id = v_uid and f.status = 'pending'
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.friend_request_create(p_username text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid;
  v_request public.friend_requests;
  v_reverse public.friend_requests;
begin
  if v_uid is null then raise exception 'Sign in before adding friends.'; end if;
  select user_id into v_target
  from public.player_profiles
  where username = lower(btrim(coalesce(p_username, '')));
  if v_target is null then raise exception 'No explorer has that username.'; end if;
  if v_target = v_uid then raise exception 'You cannot add yourself.'; end if;
  if private.are_friends(v_uid, v_target) then raise exception 'You are already friends.'; end if;

  select * into v_request
  from public.friend_requests
  where requester_id = v_uid and recipient_id = v_target
  for update;
  if v_request.status = 'pending' then
    return jsonb_build_object('id', v_request.id, 'status', 'pending');
  end if;

  select * into v_reverse
  from public.friend_requests
  where requester_id = v_target and recipient_id = v_uid
  for update;
  if v_reverse.status = 'pending' then
    raise exception 'This explorer already sent you a request. Accept it from Friends.';
  end if;

  if v_request.id is null then
    insert into public.friend_requests(requester_id, recipient_id)
    values (v_uid, v_target)
    returning * into v_request;
  else
    update public.friend_requests
    set status = 'pending', created_at = now(), responded_at = null
    where id = v_request.id
    returning * into v_request;
  end if;
  return jsonb_build_object('id', v_request.id, 'status', v_request.status);
end;
$$;

create or replace function public.friend_request_respond(p_request_id uuid, p_accept boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_request public.friend_requests;
begin
  if v_uid is null then raise exception 'Sign in before responding to requests.'; end if;
  if p_accept is null then raise exception 'Choose whether to accept the request.'; end if;
  select * into v_request
  from public.friend_requests
  where id = p_request_id and recipient_id = v_uid and status = 'pending'
  for update;
  if not found then raise exception 'That friend request is no longer pending.'; end if;

  update public.friend_requests
  set status = case when p_accept then 'accepted' else 'declined' end,
      responded_at = now()
  where id = p_request_id;

  if p_accept then
    update public.friend_requests
    set status = 'accepted', responded_at = now()
    where requester_id = v_uid
      and recipient_id = v_request.requester_id
      and status = 'pending';
  end if;
end;
$$;

create or replace function public.party_invite_create(p_room_id uuid, p_username text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_room public.party_rooms;
  v_target uuid;
  v_invite public.party_invites;
begin
  if v_uid is null then raise exception 'Sign in before inviting friends.'; end if;
  select * into v_room from public.party_rooms where id = p_room_id for update;
  if not found or not private.party_is_member(p_room_id) then
    raise exception 'Join the room before inviting friends.';
  end if;
  if v_room.status <> 'lobby' or v_room.expires_at <= now() then
    raise exception 'This room is no longer accepting invitations.';
  end if;

  select user_id into v_target
  from public.player_profiles
  where username = lower(btrim(coalesce(p_username, '')));
  if v_target is null then raise exception 'No explorer has that username.'; end if;
  if v_target = v_uid then raise exception 'You are already in this room.'; end if;
  if not private.are_friends(v_uid, v_target) then
    raise exception 'You can invite accepted friends only.';
  end if;
  if exists (select 1 from public.party_members where room_id = p_room_id and user_id = v_target) then
    raise exception 'That friend is already in this room.';
  end if;
  if exists (select 1 from public.party_members where user_id = v_target) then
    raise exception 'That friend is already in another room.';
  end if;

  insert into public.party_invites(room_id, inviter_id, invitee_id, expires_at)
  values (p_room_id, v_uid, v_target, v_room.expires_at)
  on conflict (room_id, invitee_id) do update
    set inviter_id = excluded.inviter_id,
        status = 'pending',
        created_at = now(),
        responded_at = null,
        expires_at = excluded.expires_at
  returning * into v_invite;

  return jsonb_build_object('id', v_invite.id, 'status', v_invite.status);
end;
$$;

create or replace function public.party_invites_current()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in before loading invitations.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id,
      'room_id', r.id,
      'room_code', r.code,
      'mode', r.mode,
      'inviter_id', i.inviter_id,
      'inviter_username', coalesce(inviter.username, ''),
      'inviter_name', coalesce(inviter.display_name, 'Explorer'),
      'player_count', (select count(*) from public.party_members m where m.room_id = r.id),
      'created_at', i.created_at,
      'expires_at', i.expires_at
    ) order by i.created_at desc)
    from public.party_invites i
    join public.party_rooms r on r.id = i.room_id
    left join public.player_profiles inviter on inviter.user_id = i.inviter_id
    where i.invitee_id = v_uid
      and i.status = 'pending'
      and i.expires_at > now()
      and r.status = 'lobby'
      and r.expires_at > now()
  ), '[]'::jsonb);
end;
$$;

create or replace function public.party_invite_respond(
  p_invite_id uuid,
  p_accept boolean,
  p_name text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.party_invites;
  v_room public.party_rooms;
  v_current uuid;
begin
  if v_uid is null then raise exception 'Sign in before responding to invitations.'; end if;
  if p_accept is null then raise exception 'Choose whether to accept the invitation.'; end if;
  select * into v_invite
  from public.party_invites
  where id = p_invite_id and invitee_id = v_uid and status = 'pending'
  for update;
  if not found then raise exception 'That invitation is no longer pending.'; end if;

  if not p_accept then
    update public.party_invites set status = 'declined', responded_at = now()
    where id = p_invite_id;
    return null;
  end if;

  if p_name is null or char_length(btrim(p_name)) not between 1 and 24 then
    raise exception 'Use a display name between 1 and 24 characters.';
  end if;
  select * into v_room from public.party_rooms where id = v_invite.room_id for update;
  if not found or v_room.status <> 'lobby' or v_room.expires_at <= now() then
    raise exception 'This room has expired. Ask your friend to create a new room.';
  end if;
  select room_id into v_current from public.party_members where user_id = v_uid;
  if v_current is not null then raise exception 'Leave your current room before joining another.'; end if;
  if (select count(*) from public.party_members where room_id = v_room.id) >= 8 then
    raise exception 'This room is full (8 players).';
  end if;

  insert into public.party_members(room_id, user_id, display_name)
  values (v_room.id, v_uid, btrim(p_name));
  update public.party_rooms set revision = revision + 1 where id = v_room.id;
  update public.party_invites set status = 'accepted', responded_at = now()
  where id = p_invite_id;
  update public.party_invites set status = 'declined', responded_at = now()
  where invitee_id = v_uid and status = 'pending' and id <> p_invite_id;
  return v_room.id;
end;
$$;

revoke all on function public.profile_ensure(text, text), public.profile_search(text),
  public.friend_request_list(), public.friend_request_create(text),
  public.friend_request_respond(uuid, boolean), public.party_invite_create(uuid, text),
  public.party_invites_current(), public.party_invite_respond(uuid, boolean, text)
  from public, anon;
grant execute on function public.profile_ensure(text, text), public.profile_search(text),
  public.friend_request_list(), public.friend_request_create(text),
  public.friend_request_respond(uuid, boolean), public.party_invite_create(uuid, text),
  public.party_invites_current(), public.party_invite_respond(uuid, boolean, text)
  to authenticated;
