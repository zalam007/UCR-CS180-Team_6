-- Apply after the multiplayer game migration. Existing challenge outcomes are preserved.
begin;

create table private.game_photo_reviews (
  entry_id uuid primary key references private.game_entries(id),
  review_id uuid not null unique default gen_random_uuid(),
  challenger_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending','matches','does_not_match','uncertain','unavailable')),
  reason text,
  created_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz
);
alter table private.game_photo_reviews enable row level security;
revoke all on private.game_photo_reviews from public,anon,authenticated;

-- Reserve once, under the same room/match/round locks used by scoring.
-- The caller cannot submit an AI verdict; only the service role can finish it.
create or replace function public.game_challenge(p_round_id uuid,p_entry_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.game_rounds; m private.game_matches; e private.game_entries;
  v_review uuid;
begin
  r:=private.game_lock_round(p_round_id);
  select * into m from private.game_matches where id=r.match_id;
  if m.mode='battle' or r.phase<>'review' or clock_timestamp()>=r.deadline then
    raise exception 'Challenges are not open.'; end if;
  select * into e from private.game_entries where id=p_entry_id and round_id=r.id;
  if not found or e.user_id=auth.uid() then
    raise exception 'Choose another player''s submitted photo.'; end if;
  if exists(select 1 from private.game_players where match_id=m.id and user_id=e.user_id and forfeited) then
    raise exception 'That player left the match.'; end if;
  if exists(select 1 from private.game_challenges where entry_id=e.id) then
    return jsonb_build_object('claimed',false,'snapshot',public.party_snapshot(m.room_id)); end if;
  insert into private.game_photo_reviews(entry_id,challenger_id) values(e.id,auth.uid())
    on conflict(entry_id) do nothing returning review_id into v_review;
  if v_review is null then
    return jsonb_build_object('claimed',false,'snapshot',public.party_snapshot(m.room_id)); end if;
  -- Give a challenge near the deadline enough time for the bounded AI request.
  update private.game_rounds set deadline=greatest(deadline,clock_timestamp()+interval '18 seconds') where id=r.id;
  update private.game_matches set last_action_at=clock_timestamp() where id=m.id;
  update public.party_rooms set revision=revision+1 where id=m.room_id;
  return jsonb_build_object('claimed',true,'review_id',v_review,'room_id',m.room_id,'prompt',r.prompt,
    'object_path',(select object_path from private.game_uploads where id=e.upload_id));
end;
$$;

create function public.game_review_complete(p_review_id uuid,p_status text,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_room uuid; v_round uuid; r private.game_rounds; m private.game_matches;
  review private.game_photo_reviews; v_status text; v_reason text;
begin
  if p_status is null or p_status not in ('matches','does_not_match','uncertain','unavailable') then
    raise exception 'Invalid review result.'; end if;
  select gm.room_id,gr.id into v_room,v_round from private.game_photo_reviews pr
    join private.game_entries e on e.id=pr.entry_id join private.game_rounds gr on gr.id=e.round_id
    join private.game_matches gm on gm.id=gr.match_id where pr.review_id=p_review_id;
  if v_room is null then raise exception 'Review not found.'; end if;
  perform 1 from public.party_rooms where id=v_room for update;
  select gm.* into m from private.game_matches gm join private.game_rounds gr on gr.match_id=gm.id where gr.id=v_round for update of gm;
  select * into r from private.game_rounds where id=v_round for update;
  select * into review from private.game_photo_reviews where review_id=p_review_id for update;
  if review.status='pending' then
    v_status:=p_status; v_reason:=left(p_reason,240);
    if r.phase<>'review' or clock_timestamp()>=r.deadline or m.status<>'active' or m.round_number<>r.number then
      v_status:='unavailable'; v_reason:='The review arrived too late. Photo stays accepted.';
    end if;
    update private.game_photo_reviews set status=v_status,reason=v_reason,completed_at=clock_timestamp() where review_id=p_review_id;
    if v_status='does_not_match' then
      insert into private.game_challenges(entry_id,challenger_id) values(review.entry_id,review.challenger_id)
        on conflict(entry_id) do nothing;
    end if;
    update public.party_rooms set revision=revision+1 where id=v_room;
  end if;
  -- Do not call user-authorized advancement from a service-role session.
  return jsonb_build_object('saved',true);
end;
$$;
revoke all on function public.game_review_complete(uuid,text,text) from public,anon,authenticated;
grant execute on function public.game_review_complete(uuid,text,text) to service_role;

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
    'round',jsonb_build_object('id',r.id,'prompt',r.prompt,'phase',r.phase,'starts_at',r.starts_at,'deadline',r.deadline,
      'entries',v_entries,'results',r.results,'my_vote',(select entry_id from private.game_votes where round_id=r.id and voter_id=auth.uid())));
end;
$$;
commit;
