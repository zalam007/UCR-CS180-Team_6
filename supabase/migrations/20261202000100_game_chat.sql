-- In-game text chat for members of the current multiplayer match.
-- Apply after 20261104000200_multiplayer_games.sql.
begin;

create table public.game_chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.party_rooms(id) on delete cascade,
  match_id uuid not null references private.game_matches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 24),
  body text not null check (char_length(btrim(body)) between 1 and 200),
  created_at timestamptz not null default clock_timestamp()
);

create index game_chat_messages_match_time
  on public.game_chat_messages(match_id, created_at, id);

alter table public.game_chat_messages enable row level security;
revoke all on public.game_chat_messages from anon, authenticated;
grant select on public.game_chat_messages to authenticated;

create policy "Players can read current match chat"
on public.game_chat_messages
for select to authenticated
using (
  private.party_is_member(room_id)
  and exists (
    select 1
    from public.party_rooms r
    where r.id = game_chat_messages.room_id
      and r.current_match_id = game_chat_messages.match_id
      and r.status in ('playing', 'finished')
  )
);

create function public.game_chat_send(
  p_room_id uuid,
  p_match_id uuid,
  p_body text
) returns public.game_chat_messages
language plpgsql
security definer
set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_name text;
  v_message public.game_chat_messages;
begin
  if v_user is null or not private.party_is_member(p_room_id) then
    raise exception 'Join this room first.';
  end if;

  if p_body is null or char_length(btrim(p_body)) not between 1 and 200 then
    raise exception 'Messages must contain between 1 and 200 characters.';
  end if;

  if not exists (
    select 1
    from public.party_rooms r
    join private.game_matches m on m.id = r.current_match_id
    where r.id = p_room_id
      and m.id = p_match_id
      and m.status = 'active'
  ) then
    raise exception 'Chat is only available during an active match.';
  end if;

  select p.display_name into v_name
  from private.game_players p
  where p.match_id = p_match_id
    and p.user_id = v_user
    and not p.forfeited;

  if v_name is null then
    raise exception 'You are not an active player in this match.';
  end if;

  if (
    select count(*)
    from public.game_chat_messages c
    where c.match_id = p_match_id
      and c.user_id = v_user
      and c.created_at > clock_timestamp() - interval '1 minute'
  ) >= 30 then
    raise exception 'You are sending messages too quickly. Please wait a moment.';
  end if;

  insert into public.game_chat_messages(
    room_id, match_id, user_id, display_name, body
  ) values (
    p_room_id, p_match_id, v_user, v_name, btrim(p_body)
  ) returning * into v_message;

  return v_message;
end;
$$;

revoke all on function public.game_chat_send(uuid, uuid, text) from public;
grant execute on function public.game_chat_send(uuid, uuid, text) to authenticated;

alter publication supabase_realtime add table public.game_chat_messages;

commit;
