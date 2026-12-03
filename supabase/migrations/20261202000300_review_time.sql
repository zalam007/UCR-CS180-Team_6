begin;
alter table public.party_rooms add column review_seconds integer not null default 15 check (review_seconds in (15,30,60));
alter table private.game_matches add column review_seconds integer not null default 15 check (review_seconds in (15,30,60));

create function private.game_copy_review_seconds() returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.review_seconds := (select review_seconds from public.party_rooms where id=new.room_id);
  return new;
end;
$$;
create trigger game_matches_copy_review_seconds before insert on private.game_matches for each row execute function private.game_copy_review_seconds();

create function public.party_review_seconds(p_room_id uuid,p_seconds integer) returns void language plpgsql security definer set search_path='' as $$
declare room public.party_rooms;
begin
  select * into room from public.party_rooms where id=p_room_id for update;
  if auth.uid() is null or room.host_id is distinct from auth.uid() or not private.party_is_member(room.id) then raise exception 'Only the host can change settings.'; end if;
  if room.status<>'lobby' or room.expires_at<=clock_timestamp() then raise exception 'Settings are locked during a match or after expiry.'; end if;
  if p_seconds is null or p_seconds not in (15,30,60) then raise exception 'Choose a valid review time.'; end if;
  update public.party_rooms set review_seconds=p_seconds,revision=revision+1 where id=room.id;
  update public.party_members set ready=(user_id=room.host_id) where room_id=room.id;
end;
$$;

-- Extend the installed snapshot and phase transition without replacing other game rules.
do $$
declare definition text; updated text;
begin
  select pg_get_functiondef('public.party_snapshot(uuid)'::regprocedure) into definition;
  updated := replace(definition, '''timer'',r.timer', '''review_seconds'',r.review_seconds,''timer'',r.timer');
  if updated=definition then raise exception 'Could not update party snapshot'; end if;
  execute updated;
  select pg_get_functiondef('public.game_advance(uuid,uuid,uuid)'::regprocedure) into definition;
  updated := replace(definition, 'deadline=v_now+interval ''20 seconds''', 'deadline=v_now+case when m.mode=''battle'' then interval ''20 seconds'' else make_interval(secs=>m.review_seconds) end');
  if updated=definition then raise exception 'Could not update review deadline'; end if;
  execute updated;
end;
$$;
revoke all on function private.game_copy_review_seconds() from public,anon,authenticated;
revoke all on function public.party_review_seconds(uuid,integer) from public,anon,authenticated;
grant execute on function public.party_review_seconds(uuid,integer) to authenticated;
commit;
