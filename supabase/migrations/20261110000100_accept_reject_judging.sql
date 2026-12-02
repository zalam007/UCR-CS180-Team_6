-- Apply AFTER 20261104000200_multiplayer_games.sql. Additive: do not edit earlier migrations.
-- Replaces automatic-success challenges (Album/Live) with accept/reject judging:
--   * every present, still-alive opponent may accept or reject each photo once;
--   * a photo is rejected only when rejects outnumber accepts (ties and no votes = accepted);
--   * the owner loses one life once, at round settlement (never twice for one round);
--   * judgments by players who forfeited no longer count.
-- Photo Battle voting is unchanged. Apply between matches: an in-progress review
-- phase loses the effect of challenges already made under the old rule.
begin;

create table private.game_judgments (
  entry_id uuid not null references private.game_entries(id),
  reviewer_id uuid not null,
  accept boolean not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (entry_id, reviewer_id)
);
revoke all on private.game_judgments from public, anon, authenticated;
alter table private.game_judgments enable row level security;

-- Tally helpers. Judgments from forfeited reviewers are ignored.
create function private.game_accepts(p_entry uuid) returns integer
language sql stable security definer set search_path='' as $$
  select count(*)::integer from private.game_judgments j
  join private.game_entries e on e.id=j.entry_id
  join private.game_rounds r on r.id=e.round_id
  join private.game_players p on p.match_id=r.match_id and p.user_id=j.reviewer_id
  where j.entry_id=p_entry and j.accept and not p.forfeited;
$$;
create function private.game_rejects(p_entry uuid) returns integer
language sql stable security definer set search_path='' as $$
  select count(*)::integer from private.game_judgments j
  join private.game_entries e on e.id=j.entry_id
  join private.game_rounds r on r.id=e.round_id
  join private.game_players p on p.match_id=r.match_id and p.user_id=j.reviewer_id
  where j.entry_id=p_entry and not j.accept and not p.forfeited;
$$;
create function private.game_rejected(p_entry uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select private.game_rejects(p_entry) > private.game_accepts(p_entry);
$$;
revoke all on function private.game_accepts(uuid), private.game_rejects(uuid), private.game_rejected(uuid)
  from public, anon, authenticated;

-- Settlement: identical to the previous version except "rejected" now means majority rejection.
create or replace function private.game_settle(p_round uuid) returns void
language plpgsql security definer set search_path='' as $$
declare r private.game_rounds; m private.game_matches; p private.game_players;
  v_loss integer; v_points integer; v_entry uuid; v_rejected boolean; v_count integer;
  v_results jsonb := '[]'; v_now timestamptz := clock_timestamp();
begin
  select * into r from private.game_rounds where id=p_round for update;
  if r.settled_at is not null then return; end if;
  select * into m from private.game_matches where id=r.match_id;
  select count(*) into v_count from private.game_entries e join private.game_players gp
    on gp.match_id=m.id and gp.user_id=e.user_id where e.round_id=r.id and not gp.forfeited;
  for p in select * from private.game_players where match_id=m.id order by joined_at,user_id loop
    v_loss:=0; v_points:=0; v_rejected:=false; v_entry:=null;
    select e.id,private.game_rejected(e.id)
      into v_entry,v_rejected from private.game_entries e where e.round_id=r.id and e.user_id=p.user_id;
    if not p.forfeited then
      if m.mode='battle' and v_count>=2 and v_entry is not null then
        select count(*) into v_points from private.game_votes v join private.game_players voter
          on voter.match_id=m.id and voter.user_id=v.voter_id
          where v.round_id=r.id and v.entry_id=v_entry and not voter.forfeited;
      elsif m.mode<>'battle' and p.lives>0 and (v_entry is null or coalesce(v_rejected,false)) then
        v_loss:=1;
      end if;
    end if;
    update private.game_players set lives=greatest(0,lives-v_loss),score=score+v_points
      where match_id=m.id and user_id=p.user_id;
    v_results:=v_results||jsonb_build_array(jsonb_build_object(
      'user_id',p.user_id,'display_name',p.display_name,'life_lost',v_loss,'points_added',v_points,
      'status',case when p.forfeited then 'forfeited' when m.mode<>'battle' and p.lives=0 then 'spectator'
        when v_entry is null then 'missing' when coalesce(v_rejected,false) then 'rejected' else 'accepted' end));
  end loop;
  update private.game_rounds set phase='summary',settled_at=v_now,deadline=v_now+interval '8 seconds',results=v_results where id=r.id;
end;
$$;

-- Advance: the review window now ends early once every eligible reviewer has judged every photo.
create or replace function public.game_advance(p_room_id uuid,p_match_id uuid,p_round_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare room public.party_rooms; m private.game_matches; r private.game_rounds;
  v_now timestamptz; v_eligible integer; v_present integer; v_submitted integer; v_needed integer; v_done integer;
  v_votes integer; v_changed boolean:=false;
begin
  select * into room from public.party_rooms where id=p_room_id for update;
  if auth.uid() is null or not private.party_is_member(p_room_id) then raise exception 'Join this room first.'; end if;
  if room.current_match_id is distinct from p_match_id then raise exception 'This match is no longer current.'; end if;
  select * into m from private.game_matches where id=p_match_id for update;
  select * into r from private.game_rounds where match_id=m.id and number=m.round_number for update;
  if r.id is distinct from p_round_id or m.status<>'active' then return public.party_snapshot(room.id); end if;
  v_now:=clock_timestamp();
  select count(*) into v_present from private.game_players where match_id=m.id and not forfeited;
  select count(*) into v_eligible from private.game_players where match_id=m.id and not forfeited and (m.mode='battle' or lives>0);
  if v_present=0 or (r.phase<>'summary' and v_eligible<=1) then
    perform private.game_finish(m.id,v_present=0);
    return public.party_snapshot(room.id);
  end if;
  if r.phase='countdown' and v_now>=r.deadline then
    update private.game_rounds set phase='submission',deadline=r.starts_at+make_interval(secs=>m.timer) where id=r.id returning * into r;
    v_changed:=true;
  end if;
  select count(*) into v_submitted from private.game_entries e join private.game_players p
    on p.match_id=m.id and p.user_id=e.user_id where e.round_id=r.id and not p.forfeited and (m.mode='battle' or p.lives>0);
  if r.phase='submission' and (v_now>=r.deadline or v_submitted>=v_eligible) then
    update private.game_rounds set phase=case when m.mode='battle' then 'voting' else 'review' end,
      deadline=v_now+interval '20 seconds' where id=r.id returning * into r;
    v_changed:=true;
  end if;
  -- Judgments still possible: each remaining photo times each other eligible reviewer.
  select count(*) into v_needed from private.game_entries e
    join private.game_players a on a.match_id=m.id and a.user_id=e.user_id and not a.forfeited
    join private.game_players rv on rv.match_id=m.id and not rv.forfeited and rv.lives>0 and rv.user_id<>e.user_id
    where e.round_id=r.id;
  select count(*) into v_done from private.game_judgments j
    join private.game_entries e on e.id=j.entry_id
    join private.game_players a on a.match_id=m.id and a.user_id=e.user_id and not a.forfeited
    join private.game_players rv on rv.match_id=m.id and rv.user_id=j.reviewer_id and not rv.forfeited and rv.lives>0
    where e.round_id=r.id;
  select count(*) into v_votes from private.game_votes v join private.game_players p
    on p.match_id=m.id and p.user_id=v.voter_id where v.round_id=r.id and not p.forfeited;
  if (r.phase='review' and (v_now>=r.deadline or v_done>=v_needed))
    or (r.phase='voting' and (v_now>=r.deadline or v_submitted<2 or v_votes>=v_eligible)) then
    perform private.game_settle(r.id); v_changed:=true;
  elsif r.phase='summary' and v_now>=r.deadline then
    if (m.mode='battle' and m.round_number>=m.max_rounds) or (m.mode<>'battle' and v_eligible<=1) then
      perform private.game_finish(m.id);
    else perform private.game_new_round(m.id,m.round_number+1); end if;
    v_changed:=true;
  end if;
  if v_changed then
    update public.party_rooms set revision=revision+1 where id=room.id;
    update private.game_matches set last_action_at=v_now where id=m.id and status='active';
  end if;
  return public.party_snapshot(room.id);
end;
$$;

-- Snapshot: entries now carry tallies and the caller's own judgment.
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
    'submitted',exists(select 1 from private.game_entries e where e.round_id=r.id and e.user_id=p.user_id)) order by p.joined_at,p.user_id),'[]')
    into v_players from private.game_players p where p.match_id=m.id;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'is_mine',e.user_id=auth.uid(),
    'rejected',private.game_rejected(e.id),
    'accepts',private.game_accepts(e.id),
    'rejects',private.game_rejects(e.id),
    'my_judgment',(select j.accept from private.game_judgments j where j.entry_id=e.id and j.reviewer_id=auth.uid()),
    'author_id',case when m.mode<>'battle' or r.phase='summary' or m.status<>'active' then e.user_id end,
    'author_name',case when m.mode<>'battle' or r.phase='summary' or m.status<>'active' then p.display_name end)
    order by md5(e.id::text||r.id::text)),'[]') into v_entries
    from private.game_entries e join private.game_players p on p.match_id=m.id and p.user_id=e.user_id
    where e.round_id=r.id and (r.settled_at is not null or not p.forfeited)
      and (r.phase not in ('countdown','submission') or e.user_id=auth.uid());
  return jsonb_build_object('id',m.id,'mode',m.mode,'status',m.status,'round_number',m.round_number,
    'max_rounds',m.max_rounds,'timer',m.timer,'players',v_players,'winners',m.winners,'outcome',m.outcome,
    'media_expires_at',m.media_expires_at,'server_now',clock_timestamp(),
    'round',jsonb_build_object('id',r.id,'prompt',r.prompt,'phase',r.phase,'starts_at',r.starts_at,'deadline',r.deadline,
      'entries',v_entries,'results',r.results,'my_vote',(select entry_id from private.game_votes where round_id=r.id and voter_id=auth.uid())));
end;
$$;

-- The old automatic-success challenge is retired.
create or replace function public.game_challenge(p_round_id uuid,p_entry_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  raise exception 'Challenges were replaced by accept/reject judging. Update the app.';
end;
$$;

create function public.game_judge(p_round_id uuid,p_entry_id uuid,p_accept boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.game_rounds; m private.game_matches; e private.game_entries; v_prev boolean; v_has boolean;
begin
  r:=private.game_lock_round(p_round_id);
  select * into m from private.game_matches where id=r.match_id;
  if p_accept is null then raise exception 'Choose accept or reject.'; end if;
  select accept into v_prev from private.game_judgments where entry_id=p_entry_id and reviewer_id=auth.uid();
  v_has:=found;
  -- Retrying the same judgment is safe; changing it is not allowed.
  if v_has and v_prev=p_accept then return public.party_snapshot(m.room_id); end if;
  if m.mode='battle' or r.phase<>'review' or clock_timestamp()>=r.deadline then raise exception 'Judging is not open.'; end if;
  if v_has then raise exception 'You already judged this photo.'; end if;
  select * into e from private.game_entries where id=p_entry_id and round_id=r.id;
  if not found or e.user_id=auth.uid() then raise exception 'Choose another player''s submitted photo.'; end if;
  if exists(select 1 from private.game_players where match_id=m.id and user_id=e.user_id and forfeited) then
    raise exception 'That player left the match.'; end if;
  insert into private.game_judgments(entry_id,reviewer_id,accept) values(e.id,auth.uid(),p_accept);
  update private.game_matches set last_action_at=clock_timestamp() where id=m.id;
  update public.party_rooms set revision=revision+1 where id=m.room_id;
  return public.game_advance(m.room_id,m.id,r.id);
end;
$$;
revoke all on function public.game_judge(uuid,uuid,boolean) from public, anon;
grant execute on function public.game_judge(uuid,uuid,boolean) to authenticated;

commit;
