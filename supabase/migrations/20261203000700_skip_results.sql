begin;

-- Safe to apply after skip_review, whether or not round_feedback was deployed.
do $$
declare definition text; updated text;
begin
  select pg_get_functiondef('private.game_settle(uuid)'::regprocedure) into definition;
  updated := replace(replace(definition, 'interval ''8 seconds''', 'interval ''3 seconds'''),
    'interval ''5 seconds''', 'interval ''3 seconds''');
  if position('interval ''3 seconds''' in updated)=0 then
    raise exception 'Could not update summary duration';
  end if;
  execute updated;
end;
$$;

-- Settle and advance in the final vote's transaction. Do not depend on a later
-- client timer, or on the separately installed game_advance summary shortcut.
create or replace function public.game_review_ready(p_round_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare room_id uuid; room public.party_rooms; m private.game_matches; r private.game_rounds;
begin
  select gm.room_id into room_id from private.game_rounds gr
    join private.game_matches gm on gm.id=gr.match_id where gr.id=p_round_id;
  select * into room from public.party_rooms where id=room_id for update;
  if auth.uid() is null or not private.party_is_member(room_id) then raise exception 'Join this room first.'; end if;
  select * into m from private.game_matches where id=room.current_match_id for update;
  if not exists(select 1 from private.game_players where match_id=m.id and user_id=auth.uid() and not forfeited) then
    raise exception 'You are not an active match participant.';
  end if;
  select * into r from private.game_rounds where id=p_round_id for update;
  if m.id is distinct from r.match_id then raise exception 'This round is no longer active.'; end if;
  -- Another client's final vote may already have advanced this same round.
  if m.status<>'active' or m.round_number is distinct from r.number then
    return public.party_snapshot(room.id);
  end if;
  if m.mode='battle' or r.phase not in ('review','summary') then raise exception 'Review is not open.'; end if;
  insert into private.game_review_ready(round_id,user_id) values(r.id,auth.uid()) on conflict do nothing;
  if found then update public.party_rooms set revision=revision+1 where id=room.id; end if;
  if private.game_review_all_ready(r.id,m.id) then
    update private.game_photo_reviews pr set status='unavailable',
      reason='Review skipped before the check completed.',completed_at=clock_timestamp()
      from private.game_entries e where e.id=pr.entry_id and e.round_id=r.id and pr.status='pending';
    perform private.game_settle(r.id);
    update private.game_rounds set deadline=clock_timestamp() where id=r.id;
  end if;
  return public.game_advance(room.id,m.id,r.id);
end;
$$;
revoke all on function public.game_review_ready(uuid) from public,anon,authenticated;
grant execute on function public.game_review_ready(uuid) to authenticated;

-- Shorten any summary already on screen when this migration is applied.
update private.game_rounds r set deadline=least(r.deadline,clock_timestamp()+interval '3 seconds')
  from private.game_matches m where r.match_id=m.id and r.number=m.round_number
    and m.status='active' and r.phase='summary';

commit;
