begin;

-- Every player still in the match can vote, including spectators.
create function private.game_review_all_ready(p_round uuid,p_match uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.game_players p where p.match_id=p_match and not p.forfeited)
     and not exists(select 1 from private.game_players p where p.match_id=p_match and not p.forfeited
       and not exists(select 1 from private.game_review_ready rr where rr.round_id=p_round and rr.user_id=p.user_id));
$$;
revoke all on function private.game_review_all_ready(uuid,uuid) from public,anon,authenticated;

do $$
declare definition text; updated text; original text;
begin
  select pg_get_functiondef('public.game_snapshot(uuid)'::regprocedure) into definition;
  updated := replace(definition,
    'where rr.round_id=r.id and not p.forfeited and p.lives>0',
    'where rr.round_id=r.id and not p.forfeited');
  updated := replace(updated,
    'where p.match_id=m.id and not p.forfeited and p.lives>0),''entries''',
    'where p.match_id=m.id and not p.forfeited),''entries''');
  if updated=definition then raise exception 'Could not update review vote counts'; end if;
  execute updated;

  select pg_get_functiondef('public.game_advance(uuid,uuid,uuid)'::regprocedure) into definition;
  original := '(not exists(select 1 from private.game_players p where p.match_id=m.id and not p.forfeited and p.lives>0 and not exists(select 1 from private.game_review_ready rr where rr.round_id=r.id and rr.user_id=p.user_id)) and not exists(select 1 from private.game_photo_reviews pr join private.game_entries e on e.id=pr.entry_id where e.round_id=r.id and pr.status=''pending''))';
  updated := replace(definition, original, 'private.game_review_all_ready(r.id,m.id)');
  if updated=definition then raise exception 'Could not update review skip condition'; end if;
  -- Complete pending checks as unavailable before settling so a late result cannot alter the summary.
  original := '  if (r.phase=''review'' and (';
  if position(original in updated)=0 then raise exception 'Could not locate review transition'; end if;
  updated := replace(updated, original,
    '  if r.phase=''review'' and private.game_review_all_ready(r.id,m.id) then update private.game_photo_reviews pr set status=''unavailable'',reason=''Review skipped before the check completed.'',completed_at=clock_timestamp() from private.game_entries e where e.id=pr.entry_id and e.round_id=r.id and pr.status=''pending''; end if;' || E'\n' || original);
  execute updated;
end;
$$;

create or replace function public.game_review_ready(p_round_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare room_id uuid; room public.party_rooms; m private.game_matches; r private.game_rounds;
begin
  select gm.room_id into room_id from private.game_rounds gr join private.game_matches gm on gm.id=gr.match_id where gr.id=p_round_id;
  select * into room from public.party_rooms where id=room_id for update;
  if auth.uid() is null or not private.party_is_member(room_id) then raise exception 'Join this room first.'; end if;
  select * into m from private.game_matches where id=room.current_match_id for update;
  select * into r from private.game_rounds where id=p_round_id for update;
  if m.id is distinct from r.match_id or m.status<>'active' or m.round_number is distinct from r.number then raise exception 'This round is no longer active.'; end if;
  if not exists(select 1 from private.game_players where match_id=m.id and user_id=auth.uid() and not forfeited) then raise exception 'You are not an active match participant.'; end if;
  if m.mode='battle' or r.phase<>'review' or clock_timestamp()>=r.deadline then raise exception 'Review is not open.'; end if;
  insert into private.game_review_ready(round_id,user_id) values(r.id,auth.uid()) on conflict do nothing;
  if found then update public.party_rooms set revision=revision+1 where id=room.id; end if;
  return public.game_advance(room.id,m.id,r.id);
end;
$$;
commit;
