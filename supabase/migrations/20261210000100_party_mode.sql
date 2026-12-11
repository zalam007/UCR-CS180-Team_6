create function public.party_set_mode(p_room_id uuid, p_mode text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  room public.party_rooms;
begin
  select * into room from public.party_rooms where id = p_room_id for update;
  if auth.uid() is null or room.host_id is distinct from auth.uid()
    or not private.party_is_member(room.id) then
    raise exception 'Only the host can change the game mode.';
  end if;
  if room.status <> 'lobby' or room.expires_at <= clock_timestamp() then
    raise exception 'The game mode is locked during a match or after expiry.';
  end if;
  if p_mode is null or p_mode not in ('album', 'live', 'battle') then
    raise exception 'Choose a valid game mode.';
  end if;

  if room.mode <> p_mode then
    update public.party_rooms set mode = p_mode, revision = revision + 1 where id = room.id;
    update public.party_members set ready = false where room_id = room.id and user_id <> room.host_id;
  end if;
  return public.party_snapshot(room.id);
end;
$$;

revoke all on function public.party_set_mode(uuid, text) from public, anon;
grant execute on function public.party_set_mode(uuid, text) to authenticated;
