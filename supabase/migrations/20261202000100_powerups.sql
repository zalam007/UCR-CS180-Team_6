-- Powerups for real party rooms (earned by winning rounds; max 2 held).
-- Apply AFTER 20261104000200_multiplayer_games.sql and 20261118000100_ai_photo_challenges.sql.
-- Additive: do not edit earlier migrations. Run once in the Supabase SQL Editor.
begin;

alter table public.party_rooms add column powerups boolean not null default false;
alter table private.game_matches add column powerups boolean not null default false;

-- Copy the room's setting onto the match when game_start creates it.
create function private.game_copy_powerups() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  new.powerups := coalesce((select r.powerups from public.party_rooms r where r.id=new.room_id),false);
  return new;
end;
$$;
create trigger game_matches_copy_powerups before insert on private.game_matches
  for each row execute function private.game_copy_powerups();

-- Inventory = rows with used_round is null. A powerup used in round N is "active" for round N.
create table private.game_powerups (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references private.game_matches(id),
  user_id uuid not null,
  powerup text not null check (powerup in ('extraLife','extraTime','skipRound','shield')),
  dealt_round integer not null,
  used_round integer,
  used_at timestamptz
);
create index game_powerups_match_user on private.game_powerups(match_id,user_id);
revoke all on private.game_powerups from public,anon,authenticated;
alter table private.game_powerups enable row level security;

-- Host toggle, usable only in the lobby. Mirrors party_settings: changing it clears non-host readiness.
create function public.party_powerups(p_room_id uuid,p_enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare room public.party_rooms;
begin
  select * into room from public.party_rooms where id=p_room_id for update;
  if auth.uid() is null or room.host_id is distinct from auth.uid() or not private.party_is_member(room.id) then
    raise exception 'Only the host can change settings.'; end if;
  if room.status<>'lobby' or room.expires_at<=clock_timestamp() then
    raise exception 'Settings are locked during a match or after expiry.'; end if;
  if p_enabled is null then raise exception 'Choose valid game settings.'; end if;
  update public.party_rooms set powerups=p_enabled,revision=revision+1 where id=room.id;
  update public.party_members set ready=(user_id=room.host_id) where room_id=room.id;
end;
$$;

-- Powerups are EARNED, not dealt. When a round settles, only the round's winner gets one, and nobody can hold
-- more than 2 (change v_max below to change the limit; keep MAX_POWERUPS in engine.ts the same).
--   * Album / Live: the first player whose photo was accepted (earliest submission) wins the round's powerup.
--   * Photo Battle: the player with the most votes wins it (a tie goes to the earlier submission); no votes = none.
--   * The winner gets one random powerup, unless they already hold the max (then nothing is awarded).
--   * Extra Life is left out of the draw when the winner is already at full lives.
--   * Photo Battle only gets extraTime: lives never change there.
-- game_settle writes settled_at and results in one UPDATE, so a BEFORE trigger can read the results, pick the
-- winner, and add "powerup_won" / "powerup_full" to the winner's row. Triggers on the same event run
-- alphabetically: this one ("..._award") runs before the shield/skip refund ("..._saves").
create function private.game_award_powerup() returns trigger
language plpgsql security definer set search_path='' as $$
declare m private.game_matches; v_winner uuid; v_have integer; v_lives integer;
  v_pool text[]; v_pick text; v_elem jsonb; v_out jsonb := '[]'::jsonb;
  v_max constant integer := 2;
begin
  if old.settled_at is not null or new.settled_at is null or new.results is null then return new; end if;
  select * into m from private.game_matches where id=new.match_id;
  if not m.powerups then return new; end if;

  select r.user_id into v_winner
  from (
    select (x->>'user_id')::uuid as user_id, coalesce((x->>'points_added')::integer,0) as pts
    from jsonb_array_elements(new.results) x
    where x->>'status'='accepted'
  ) r
  join private.game_entries e on e.round_id=new.id and e.user_id=r.user_id
  where m.mode<>'battle' or r.pts>0
  order by case when m.mode='battle' then r.pts else 0 end desc, e.submitted_at, r.user_id
  limit 1;
  if v_winner is null then return new; end if;

  select count(*) into v_have from private.game_powerups
    where match_id=m.id and user_id=v_winner and used_round is null;

  if v_have < v_max then
    v_pool := case when m.mode='battle' then array['extraTime']
                   else array['extraLife','extraTime','skipRound','shield'] end;
    select lives into v_lives from private.game_players where match_id=m.id and user_id=v_winner;
    if m.mode<>'battle' and v_lives >= m.max_lives then v_pool := array_remove(v_pool,'extraLife'); end if;
    v_pick := v_pool[1+floor(random()*cardinality(v_pool))::integer];
    insert into private.game_powerups(match_id,user_id,powerup,dealt_round)
      values(m.id,v_winner,v_pick,new.number);
  end if;

  for v_elem in select value from jsonb_array_elements(new.results) loop
    if (v_elem->>'user_id')::uuid = v_winner then
      v_elem := v_elem || case when v_pick is not null
        then jsonb_build_object('powerup_won',v_pick)
        else jsonb_build_object('powerup_full',true) end;
    end if;
    v_out := v_out || jsonb_build_array(v_elem);
  end loop;
  new.results := v_out;
  return new;
end;
$$;
create trigger game_rounds_powerup_award before update of settled_at on private.game_rounds
  for each row execute function private.game_award_powerup();

-- A player who used Skip Round cannot reserve an upload or submit an entry that round.
create function private.game_block_skipped() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(
    select 1 from private.game_powerups pu
    join private.game_rounds r on r.match_id=pu.match_id and r.id=new.round_id
    where pu.user_id=new.user_id and pu.powerup='skipRound' and pu.used_round=r.number
  ) then
    raise exception 'You used Skip Round, so you are sitting this round out.';
  end if;
  return new;
end;
$$;
create trigger game_uploads_block_skipped before insert on private.game_uploads
  for each row execute function private.game_block_skipped();
create trigger game_entries_block_skipped before insert on private.game_entries
  for each row execute function private.game_block_skipped();

-- Settlement has already taken the life by the time it writes the round's results.
-- Give it back to shielded or skipping players and record why in the results JSON.
create function private.game_apply_powerup_saves() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_elem jsonb; v_out jsonb := '[]'::jsonb; v_saved text; v_lost integer; v_uid uuid;
begin
  if old.settled_at is not null or new.settled_at is null or new.results is null then return new; end if;
  for v_elem in select value from jsonb_array_elements(new.results) loop
    v_lost := coalesce((v_elem->>'life_lost')::integer,0);
    if v_lost > 0 then
      v_uid := (v_elem->>'user_id')::uuid;
      v_saved := case
        when exists(select 1 from private.game_powerups pu where pu.match_id=new.match_id
          and pu.user_id=v_uid and pu.used_round=new.number and pu.powerup='skipRound') then 'skipRound'
        when exists(select 1 from private.game_powerups pu where pu.match_id=new.match_id
          and pu.user_id=v_uid and pu.used_round=new.number and pu.powerup='shield') then 'shield'
      end;
      if v_saved is not null then
        update private.game_players set lives=lives+v_lost where match_id=new.match_id and user_id=v_uid;
        v_elem := v_elem || jsonb_build_object('life_lost',0,'saved_by',v_saved);
      end if;
    end if;
    v_out := v_out || jsonb_build_array(v_elem);
  end loop;
  new.results := v_out;
  return new;
end;
$$;
create trigger game_rounds_powerup_saves before update of settled_at on private.game_rounds
  for each row execute function private.game_apply_powerup_saves();

-- Use a powerup from your inventory. Same rules as the solo demo's engine.
create function public.game_use_powerup(p_round_id uuid,p_powerup text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.game_rounds; m private.game_matches; v_id uuid; v_lives integer;
begin
  r:=private.game_lock_round(p_round_id);
  select * into m from private.game_matches where id=r.match_id;
  if not m.powerups then raise exception 'Powerups are off for this match.'; end if;
  if p_powerup is null or p_powerup not in ('extraLife','extraTime','skipRound','shield') then
    raise exception 'Unknown powerup.'; end if;
  if m.mode='battle' and p_powerup<>'extraTime' then
    raise exception 'That powerup is not available in Photo Battle.'; end if;
  if r.phase not in ('submission','review') or clock_timestamp()>=r.deadline then
    raise exception 'Powerups can only be used while a round is in progress.'; end if;
  if p_powerup in ('extraTime','skipRound') and r.phase<>'submission' then
    raise exception 'That powerup only works while the hunt is on.'; end if;

  select id into v_id from private.game_powerups
    where match_id=m.id and user_id=auth.uid() and powerup=p_powerup and used_round is null
    order by dealt_round,id limit 1 for update;
  if v_id is null then raise exception 'You do not have that powerup.'; end if;

  if p_powerup in ('shield','skipRound') and exists(
    select 1 from private.game_powerups where match_id=m.id and user_id=auth.uid()
      and powerup=p_powerup and used_round=r.number) then
    raise exception 'That powerup is already active this round.'; end if;
  if p_powerup='skipRound' and exists(
    select 1 from private.game_entries where round_id=r.id and user_id=auth.uid()) then
    raise exception 'You already submitted a photo this round.'; end if;

  if p_powerup='extraLife' then
    select lives into v_lives from private.game_players where match_id=m.id and user_id=auth.uid();
    if v_lives >= m.max_lives then raise exception 'You are already at full lives.'; end if;
    update private.game_players set lives=lives+1 where match_id=m.id and user_id=auth.uid();
  elsif p_powerup='extraTime' then
    update private.game_rounds set deadline=deadline+interval '15 seconds' where id=r.id;
  end if;

  update private.game_powerups set used_round=r.number,used_at=clock_timestamp() where id=v_id;
  update private.game_matches set last_action_at=clock_timestamp() where id=m.id;
  update public.party_rooms set revision=revision+1 where id=m.room_id;
  return public.party_snapshot(m.room_id);
end;
$$;

-- Snapshots: add the room setting, each player's public "skipped" flag, and the caller's own inventory.
create or replace function public.party_snapshot(p_room_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r public.party_rooms;
begin
  if auth.uid() is null or not private.party_is_member(p_room_id) then raise exception 'You are no longer a member of this room.'; end if;
  select * into r from public.party_rooms where id=p_room_id;
  return jsonb_build_object('id',r.id,'code',r.code,'host_id',r.host_id,'mode',r.mode,'status',r.status,
    'timer',r.timer,'lives',r.lives,'rounds',r.rounds,'powerups',r.powerups,'revision',r.revision,'expires_at',r.expires_at,
    'members',(select coalesce(jsonb_agg(jsonb_build_object('user_id',user_id,'display_name',display_name,'ready',ready,'joined_at',joined_at)
      order by joined_at,user_id),'[]') from public.party_members where room_id=r.id),
    'match',public.game_snapshot(r.id));
end;
$$;

create or replace function public.game_snapshot(p_room_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare m private.game_matches; r private.game_rounds; v_entries jsonb; v_players jsonb;
begin
  if auth.uid() is null or not private.party_is_member(p_room_id) then raise exception 'Join this room first.'; end if;
  select gm.* into m from private.game_matches gm join public.party_rooms pr on pr.current_match_id=gm.id where pr.id=p_room_id;
  if not found then return null; end if;
  select * into r from private.game_rounds where match_id=m.id and number=m.round_number;
  select coalesce(jsonb_agg(jsonb_build_object('user_id',p.user_id,'display_name',p.display_name,
    'lives',p.lives,'score',p.score,'forfeited',p.forfeited,
    'submitted',exists(select 1 from private.game_entries e where e.round_id=r.id and e.user_id=p.user_id),
    'skipped',exists(select 1 from private.game_powerups pu where pu.match_id=m.id and pu.user_id=p.user_id
      and pu.used_round=r.number and pu.powerup='skipRound')) order by p.joined_at,p.user_id),'[]')
    into v_players from private.game_players p where p.match_id=m.id;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'is_mine',e.user_id=auth.uid(),
    'rejected',exists(select 1 from private.game_challenges c where c.entry_id=e.id),
    'review_status',case when pr.status='pending' and (r.phase<>'review' or clock_timestamp()>=r.deadline or m.status<>'active') then 'unavailable' else pr.status end,
    'review_reason',case when pr.status='pending' and (r.phase<>'review' or clock_timestamp()>=r.deadline or m.status<>'active') then 'AI review timed out. Photo stays accepted.' else pr.reason end,
    'author_id',case when m.mode<>'battle' or r.phase='summary' or m.status<>'active' then e.user_id end,
    'author_name',case when m.mode<>'battle' or r.phase='summary' or m.status<>'active' then p.display_name end)
    order by md5(e.id::text||r.id::text)),'[]') into v_entries
    from private.game_entries e join private.game_players p on p.match_id=m.id and p.user_id=e.user_id
    left join private.game_photo_reviews pr on pr.entry_id=e.id
    where e.round_id=r.id and (r.settled_at is not null or not p.forfeited)
      and (r.phase not in ('countdown','submission') or e.user_id=auth.uid());
  return jsonb_build_object('id',m.id,'mode',m.mode,'status',m.status,'round_number',m.round_number,
    'max_rounds',m.max_rounds,'timer',m.timer,'players',v_players,'winners',m.winners,'outcome',m.outcome,
    'media_expires_at',m.media_expires_at,'server_now',clock_timestamp(),
    'powerups',jsonb_build_object(
      'enabled',m.powerups,
      'inventory',coalesce((select jsonb_agg(pu.powerup order by pu.dealt_round,pu.id) from private.game_powerups pu
        where pu.match_id=m.id and pu.user_id=auth.uid() and pu.used_round is null),'[]'::jsonb),
      'active',coalesce((select jsonb_agg(distinct pu.powerup) from private.game_powerups pu
        where pu.match_id=m.id and pu.user_id=auth.uid() and pu.used_round=r.number
          and pu.powerup in ('shield','skipRound')),'[]'::jsonb)),
    'round',jsonb_build_object('id',r.id,'prompt',r.prompt,'phase',r.phase,'starts_at',r.starts_at,'deadline',r.deadline,
      'entries',v_entries,'results',r.results,'my_vote',(select entry_id from private.game_votes where round_id=r.id and voter_id=auth.uid())));
end;
$$;

-- Private helpers are never callable by clients; the two new RPCs are for signed-in players only.
revoke all on function private.game_copy_powerups(),private.game_award_powerup(),
  private.game_block_skipped(),private.game_apply_powerup_saves() from public,anon,authenticated;
revoke all on function public.party_powerups(uuid,boolean),public.game_use_powerup(uuid,text) from public,anon,authenticated;
grant execute on function public.party_powerups(uuid,boolean),public.game_use_powerup(uuid,text) to authenticated;

commit;