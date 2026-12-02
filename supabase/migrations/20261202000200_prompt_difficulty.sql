-- Prompt difficulty for real party rooms (easy / medium / hard / mixed).
-- Apply AFTER 20261202000100_powerups.sql (this file redefines party_snapshot, which
-- that migration also changed, so the order matters). Additive: earlier migrations are untouched.
--   * "mixed" ramps up: rounds 1-2 easy, 3-4 medium, 5+ hard.
begin;

alter table public.party_rooms
  add column difficulty text not null default 'mixed'
  check (difficulty in ('easy','medium','hard','mixed'));
alter table private.game_matches
  add column difficulty text not null default 'mixed'
  check (difficulty in ('easy','medium','hard','mixed'));

-- Copy the room's setting onto the match when game_start creates it.
create function private.game_copy_difficulty() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  new.difficulty := coalesce((select r.difficulty from public.party_rooms r where r.id=new.room_id),'mixed');
  return new;
end;
$$;
create trigger game_matches_copy_difficulty before insert on private.game_matches
  for each row execute function private.game_copy_difficulty();

-- Host-only setting, lobby only. Mirrors party_settings: changing it clears non-host readiness.
create function public.party_difficulty(p_room_id uuid,p_difficulty text) returns void
language plpgsql security definer set search_path='' as $$
declare room public.party_rooms;
begin
  select * into room from public.party_rooms where id=p_room_id for update;
  if auth.uid() is null or room.host_id is distinct from auth.uid() or not private.party_is_member(room.id) then
    raise exception 'Only the host can change settings.'; end if;
  if room.status<>'lobby' or room.expires_at<=clock_timestamp() then
    raise exception 'Settings are locked during a match or after expiry.'; end if;
  if p_difficulty is null or p_difficulty not in ('easy','medium','hard','mixed') then
    raise exception 'Choose valid game settings.'; end if;
  update public.party_rooms set difficulty=p_difficulty,revision=revision+1 where id=room.id;
  update public.party_members set ready=(user_id=room.host_id) where room_id=room.id;
end;
$$;

-- Replaces the original game_new_round: same behavior (no repeated prompts within a match),
-- but the candidates come from the match's difficulty tier.
-- Keep these lists in step with promptTiers in src/domain/game/engine.ts (the solo demo).
create or replace function private.game_new_round(p_match uuid, p_number integer) returns void
language plpgsql security definer set search_path='' as $$
declare v_prompt text; v_now timestamptz := clock_timestamp(); v_diff text; v_tier text; v_pool text[];
begin
  select difficulty into v_diff from private.game_matches where id=p_match;
  v_tier := case
    when v_diff='mixed' then case when p_number<=2 then 'easy' when p_number<=4 then 'medium' else 'hard' end
    else coalesce(v_diff,'easy') end;
  v_pool := case v_tier
    when 'easy' then array[
      'Find something orange.','Find something round.','Find something that makes you smile.',
      'Find something red.','Find a flower.','Find a tree.','Find a mountain.','Find a building.',
      'Find a street sign.','Find a book.','Find a dog.','Find a table.','Find a car.',
      'Find an instrument.','Find a fruit.']
    when 'medium' then array[
      'Find something made of wood.','Find something with a face on it.','Find something with writing on it.',
      'Find something shiny.','Find two things that are the same color.','Find something you use every day.',
      'Find something with wheels.','Find a bird.','Find something soft.','Find something with stripes.',
      'Find something you could eat for breakfast.','Find a number somewhere.',
      'Find something that is taller than you.','Find something with a handle.','Find a pair of shoes.']
    else array[
      'Find a reflection of yourself.','Find three of the same thing in one shot.','Find something older than you.',
      'Find a shadow that looks like something else.','Find something with a repeating pattern.',
      'Find something that is both blue and round.','Find something that could fit in your pocket but isn''t.',
      'Find something you would find in a toolbox.','Find a perfectly straight line.',
      'Find something that has more than five colors.','Find something that is hiding in plain sight.',
      'Find a symbol or logo you can name.','Find something that makes noise.',
      'Find something that has been recycled or reused.','Find something that tells you the time.']
    end;
  select candidate into v_prompt from unnest(v_pool) candidate where not exists (
    select 1 from private.game_rounds where match_id=p_match and prompt=candidate
  ) order by random() limit 1;
  if v_prompt is null then
    v_prompt := v_pool[1+floor(random()*cardinality(v_pool))::integer];
  end if;
  insert into private.game_rounds(match_id,number,prompt,starts_at,deadline)
    values(p_match,p_number,v_prompt,v_now+interval '3 seconds',v_now+interval '3 seconds');
  update private.game_matches set round_number=p_number,last_action_at=v_now where id=p_match;
end;
$$;

-- Room snapshot: adds 'difficulty' (and keeps 'powerups' from the previous migration).
create or replace function public.party_snapshot(p_room_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r public.party_rooms;
begin
  if auth.uid() is null or not private.party_is_member(p_room_id) then raise exception 'You are no longer a member of this room.'; end if;
  select * into r from public.party_rooms where id=p_room_id;
  return jsonb_build_object('id',r.id,'code',r.code,'host_id',r.host_id,'mode',r.mode,'status',r.status,
    'timer',r.timer,'lives',r.lives,'rounds',r.rounds,'powerups',r.powerups,'difficulty',r.difficulty,
    'revision',r.revision,'expires_at',r.expires_at,
    'members',(select coalesce(jsonb_agg(jsonb_build_object('user_id',user_id,'display_name',display_name,'ready',ready,'joined_at',joined_at)
      order by joined_at,user_id),'[]') from public.party_members where room_id=r.id),
    'match',public.game_snapshot(r.id));
end;
$$;

revoke all on function private.game_copy_difficulty(),private.game_new_round(uuid,integer)
  from public,anon,authenticated;
revoke all on function public.party_difficulty(uuid,text) from public,anon,authenticated;
grant execute on function public.party_difficulty(uuid,text) to authenticated;

commit;