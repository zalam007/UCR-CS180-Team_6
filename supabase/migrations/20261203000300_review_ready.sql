begin;
-- Also supports projects where the earlier review-time migration was not applied.
alter table public.party_rooms add column if not exists review_seconds integer not null default 10;
alter table private.game_matches add column if not exists review_seconds integer not null default 10;
alter table public.party_rooms drop constraint if exists party_rooms_review_seconds_check;
alter table public.party_rooms add constraint party_rooms_review_seconds_check check (review_seconds in (10,15,30,60));
alter table public.party_rooms alter column review_seconds set default 10;
alter table private.game_matches drop constraint if exists game_matches_review_seconds_check;
alter table private.game_matches add constraint game_matches_review_seconds_check check (review_seconds in (10,15,30,60));
alter table private.game_matches alter column review_seconds set default 10;

create or replace function private.game_copy_review_seconds() returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.review_seconds := (select review_seconds from public.party_rooms where id=new.room_id);
  return new;
end;
$$;
create or replace trigger game_matches_copy_review_seconds before insert on private.game_matches
  for each row execute function private.game_copy_review_seconds();
revoke all on function private.game_copy_review_seconds() from public,anon,authenticated;

do $$
declare definition text; updated text;
begin
  select pg_get_functiondef('public.party_snapshot(uuid)'::regprocedure) into definition;
  if position('r.review_seconds' in definition)=0 then
    updated := replace(definition, '''timer'',r.timer', '''review_seconds'',r.review_seconds,''timer'',r.timer');
    if updated=definition then raise exception 'Could not update party review time'; end if;
    execute updated;
  end if;
  select pg_get_functiondef('public.game_advance(uuid,uuid,uuid)'::regprocedure) into definition;
  if position('m.review_seconds' in definition)=0 then
    updated := replace(definition, 'deadline=v_now+interval ''20 seconds''', 'deadline=v_now+case when m.mode=''battle'' then interval ''20 seconds'' else make_interval(secs=>m.review_seconds) end');
    if updated=definition then raise exception 'Could not update review deadline'; end if;
    execute updated;
  end if;
end;
$$;

create or replace function public.party_review_seconds(p_room_id uuid,p_seconds integer) returns void language plpgsql security definer set search_path='' as $$
declare room public.party_rooms;
begin
  select * into room from public.party_rooms where id=p_room_id for update;
  if auth.uid() is null or room.host_id is distinct from auth.uid() or not private.party_is_member(room.id) then raise exception 'Only the host can change settings.'; end if;
  if room.status<>'lobby' or room.expires_at<=clock_timestamp() then raise exception 'Settings are locked during a match or after expiry.'; end if;
  if p_seconds is null or p_seconds not in (10,15,30,60) then raise exception 'Choose a valid review time.'; end if;
  update public.party_rooms set review_seconds=p_seconds,revision=revision+1 where id=room.id;
  update public.party_members set ready=(user_id=room.host_id) where room_id=room.id;
end;
$$;

create table private.game_review_ready (
  round_id uuid not null references private.game_rounds(id),
  user_id uuid not null,
  primary key (round_id,user_id)
);
alter table private.game_review_ready enable row level security;
revoke all on private.game_review_ready from public, anon, authenticated;

-- Extend the installed snapshot and advancement logic while preserving other rules.
do $$
declare definition text; updated text;
begin
  select pg_get_functiondef('public.game_snapshot(uuid)'::regprocedure) into definition;
  updated := replace(definition, '''entries'',v_entries',
    '''review_ready'',exists(select 1 from private.game_review_ready rr where rr.round_id=r.id and rr.user_id=auth.uid()),''review_ready_count'',(select count(*) from private.game_review_ready rr join private.game_players p on p.match_id=m.id and p.user_id=rr.user_id where rr.round_id=r.id and not p.forfeited and p.lives>0),''review_eligible_count'',(select count(*) from private.game_players p where p.match_id=m.id and not p.forfeited and p.lives>0),''entries'',v_entries');
  if updated=definition then raise exception 'Could not update game snapshot'; end if;
  execute updated;
  select pg_get_functiondef('public.game_advance(uuid,uuid,uuid)'::regprocedure) into definition;
  updated := replace(definition, 'v_now>=r.deadline or v_valid=0',
    'v_now>=r.deadline or v_valid=0 or (not exists(select 1 from private.game_players p where p.match_id=m.id and not p.forfeited and p.lives>0 and not exists(select 1 from private.game_review_ready rr where rr.round_id=r.id and rr.user_id=p.user_id)) and not exists(select 1 from private.game_photo_reviews pr join private.game_entries e on e.id=pr.entry_id where e.round_id=r.id and pr.status=''pending''))');
  if updated=definition then
    updated := replace(definition, 'v_now>=r.deadline or v_done>=v_needed',
      'v_now>=r.deadline or v_done>=v_needed or (not exists(select 1 from private.game_players p where p.match_id=m.id and not p.forfeited and p.lives>0 and not exists(select 1 from private.game_review_ready rr where rr.round_id=r.id and rr.user_id=p.user_id)) and not exists(select 1 from private.game_photo_reviews pr join private.game_entries e on e.id=pr.entry_id where e.round_id=r.id and pr.status=''pending''))');
  end if;
  if updated=definition then raise exception 'Could not update review advancement'; end if;
  execute updated;
end;
$$;

create function public.game_review_ready(p_round_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.game_rounds; m private.game_matches;
begin
  r := private.game_lock_round(p_round_id);
  select * into m from private.game_matches where id=r.match_id;
  if m.mode='battle' or r.phase<>'review' or clock_timestamp()>=r.deadline then raise exception 'Review is not open.'; end if;
  insert into private.game_review_ready(round_id,user_id) values(r.id,auth.uid()) on conflict do nothing;
  if found then update public.party_rooms set revision=revision+1 where id=m.room_id; end if;
  return public.game_advance(m.room_id,m.id,r.id);
end;
$$;
revoke all on function public.game_review_ready(uuid) from public,anon,authenticated;
grant execute on function public.game_review_ready(uuid) to authenticated;
revoke all on function public.party_review_seconds(uuid,integer) from public,anon,authenticated;
grant execute on function public.party_review_seconds(uuid,integer) to authenticated;
commit;
