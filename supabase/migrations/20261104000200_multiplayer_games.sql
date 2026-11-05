-- Apply AFTER 20261104000100_party_lobbies.sql. Do not rerun the first migration.
begin;

alter table public.party_rooms drop constraint party_rooms_status_check;
alter table public.party_rooms add constraint party_rooms_status_check
  check (status in ('lobby','playing','finished','closed'));
alter table public.party_rooms add column current_match_id uuid;

create table private.game_matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.party_rooms(id),
  mode text not null check (mode in ('album','live','battle')),
  timer integer not null check (timer in (15,30,60)),
  max_lives integer not null check (max_lives in (1,3,5)),
  max_rounds integer not null check (max_rounds in (1,3,5)),
  round_number integer not null default 1,
  status text not null default 'active' check (status in ('active','finished','abandoned')),
  started_by uuid not null,
  start_request uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  last_action_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  media_expires_at timestamptz,
  outcome text,
  winners uuid[] not null default '{}',
  unique (started_by,start_request)
);
alter table public.party_rooms add foreign key (current_match_id) references private.game_matches(id);

create table private.game_players (
  match_id uuid not null references private.game_matches(id),
  user_id uuid not null,
  display_name text not null,
  joined_at timestamptz not null,
  lives integer not null check (lives >= 0),
  score integer not null default 0 check (score >= 0),
  forfeited boolean not null default false,
  primary key (match_id,user_id)
);
create table private.game_rounds (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references private.game_matches(id),
  number integer not null,
  prompt text not null,
  phase text not null default 'countdown' check (phase in ('countdown','submission','review','voting','summary')),
  starts_at timestamptz not null,
  deadline timestamptz not null,
  settled_at timestamptz,
  results jsonb,
  unique (match_id,number)
);
create table private.game_uploads (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references private.game_rounds(id),
  user_id uuid not null,
  request_id uuid not null,
  object_path text not null unique,
  created_at timestamptz not null default clock_timestamp(),
  validated boolean not null default false,
  width integer,
  height integer,
  submitted_at timestamptz,
  unique (user_id,request_id)
);
create index game_uploads_round_user on private.game_uploads(round_id,user_id);
create table private.game_entries (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references private.game_rounds(id),
  user_id uuid not null,
  upload_id uuid not null unique references private.game_uploads(id),
  submitted_at timestamptz not null default clock_timestamp(),
  unique (round_id,user_id)
);
create table private.game_challenges (
  entry_id uuid primary key references private.game_entries(id),
  challenger_id uuid not null,
  created_at timestamptz not null default clock_timestamp()
);
create table private.game_votes (
  round_id uuid not null references private.game_rounds(id),
  voter_id uuid not null,
  entry_id uuid not null references private.game_entries(id),
  created_at timestamptz not null default clock_timestamp(),
  primary key (round_id,voter_id)
);
create table private.game_cleanup (
  object_path text primary key,
  due_at timestamptz not null,
  claimed_until timestamptz,
  attempts integer not null default 0,
  last_error text,
  completed_at timestamptz
);
create index game_cleanup_pending on private.game_cleanup(due_at) where completed_at is null;
create table private.game_config (key text primary key, value text not null);
insert into private.game_config values
  ('cleanup_token', replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''));

-- Private schemas are not an authorization boundary by themselves.
revoke all on all tables in schema private from public,anon,authenticated;
alter table private.game_matches enable row level security;
alter table private.game_players enable row level security;
alter table private.game_rounds enable row level security;
alter table private.game_uploads enable row level security;
alter table private.game_entries enable row level security;
alter table private.game_challenges enable row level security;
alter table private.game_votes enable row level security;
alter table private.game_cleanup enable row level security;
alter table private.game_config enable row level security;

create function private.game_new_round(p_match uuid, p_number integer) returns void
language plpgsql security definer set search_path='' as $$
declare v_prompt text; v_now timestamptz := clock_timestamp();
begin
  select candidate into v_prompt from unnest(array[
    'Find something orange.','Find a flower.','Find something round.',
    'Find a tree.','Find an interesting building.','Find something that makes you smile.',
    'Find something blue.','Find something with a pattern.','Find something tiny.',
    'Find something that casts a shadow.','Find something made of wood.','Find something shiny.'
  ]) candidate where not exists (
    select 1 from private.game_rounds where match_id=p_match and prompt=candidate
  ) order by random() limit 1;
  if v_prompt is null then
    v_prompt := (array['Find something orange.','Find a flower.','Find something round.','Find something blue.'])[1+floor(random()*4)::integer];
  end if;
  insert into private.game_rounds(match_id,number,prompt,starts_at,deadline)
    values(p_match,p_number,v_prompt,v_now+interval '3 seconds',v_now+interval '3 seconds');
  update private.game_matches set round_number=p_number,last_action_at=v_now where id=p_match;
end;
$$;

create function private.game_finish(p_match uuid, p_abandoned boolean default false) returns void
language plpgsql security definer set search_path='' as $$
declare m private.game_matches; v_winners uuid[]; v_now timestamptz := clock_timestamp(); v_outcome text;
begin
  select * into m from private.game_matches where id=p_match for update;
  if m.status <> 'active' then return; end if;
  if p_abandoned or not exists(select 1 from private.game_players where match_id=m.id and not forfeited) then
    v_winners := '{}'; v_outcome := 'abandoned';
  elsif m.mode='battle' then
    select coalesce(array_agg(user_id),'{}') into v_winners from private.game_players
      where match_id=m.id and not forfeited and score=(select max(score) from private.game_players where match_id=m.id and not forfeited);
    v_outcome := case when cardinality(v_winners)>1 then 'shared' else 'winner' end;
  else
    select coalesce(array_agg(user_id),'{}') into v_winners from private.game_players where match_id=m.id and not forfeited and lives>0;
    v_outcome := case when cardinality(v_winners)=0 then 'draw' else 'winner' end;
  end if;
  update private.game_matches set status=case when v_outcome='abandoned' then 'abandoned' else 'finished' end,
    outcome=v_outcome,winners=v_winners,finished_at=v_now,media_expires_at=v_now+interval '15 minutes',last_action_at=v_now where id=m.id;
  insert into private.game_cleanup(object_path,due_at)
    select u.object_path,v_now+interval '15 minutes' from private.game_uploads u
    join private.game_rounds r on r.id=u.round_id where r.match_id=m.id
    on conflict(object_path) do update set due_at=least(private.game_cleanup.due_at,excluded.due_at);
  update public.party_rooms set status=case when status='closed' then 'closed' else 'finished' end,
    revision=revision+1 where id=m.room_id;
end;
$$;

create function private.game_settle(p_round uuid) returns void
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
    select e.id,exists(select 1 from private.game_challenges c where c.entry_id=e.id)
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

create function public.game_snapshot(p_room_id uuid) returns jsonb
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

create or replace function public.party_snapshot(p_room_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r public.party_rooms;
begin
  if auth.uid() is null or not private.party_is_member(p_room_id) then raise exception 'You are no longer a member of this room.'; end if;
  select * into r from public.party_rooms where id=p_room_id;
  return jsonb_build_object('id',r.id,'code',r.code,'host_id',r.host_id,'mode',r.mode,'status',r.status,
    'timer',r.timer,'lives',r.lives,'rounds',r.rounds,'revision',r.revision,'expires_at',r.expires_at,
    'members',(select coalesce(jsonb_agg(jsonb_build_object('user_id',user_id,'display_name',display_name,'ready',ready,'joined_at',joined_at)
      order by joined_at,user_id),'[]') from public.party_members where room_id=r.id),
    'match',public.game_snapshot(r.id));
end;
$$;
create or replace function public.party_current() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_room uuid;
begin
  if auth.uid() is null then raise exception 'Sign in as a guest first.'; end if;
  select room_id into v_room from public.party_members where user_id=auth.uid();
  if v_room is null then return null; end if;
  return public.party_snapshot(v_room);
end;
$$;

create function public.game_start(p_room_id uuid,p_revision bigint,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare room public.party_rooms; v_match uuid;
begin
  select * into room from public.party_rooms where id=p_room_id for update;
  if auth.uid() is null or not private.party_is_member(p_room_id) or room.host_id is distinct from auth.uid() then
    raise exception 'Only the host can start the match.'; end if;
  select id into v_match from private.game_matches where started_by=auth.uid() and start_request=p_request_id;
  if v_match is not null then
    if v_match is distinct from room.current_match_id then raise exception 'This start request belongs to an older match.'; end if;
    return public.party_snapshot(p_room_id);
  end if;
  if room.status<>'lobby' or room.expires_at<=clock_timestamp() then raise exception 'This room is not an open lobby.'; end if;
  if p_revision is distinct from room.revision then raise exception 'The lobby changed. Check readiness and try again.'; end if;
  if p_request_id is null then raise exception 'A request ID is required.'; end if;
  if (select count(*) from public.party_members where room_id=p_room_id)<2 then raise exception 'At least two players are needed.'; end if;
  if exists(select 1 from public.party_members where room_id=p_room_id and not ready) then raise exception 'Everyone must be ready.'; end if;
  insert into private.game_matches(room_id,mode,timer,max_lives,max_rounds,started_by,start_request)
    values(room.id,room.mode,room.timer,room.lives,room.rounds,auth.uid(),p_request_id) returning id into v_match;
  insert into private.game_players(match_id,user_id,display_name,joined_at,lives)
    select v_match,user_id,display_name,joined_at,room.lives from public.party_members where room_id=room.id;
  perform private.game_new_round(v_match,1);
  update public.party_rooms set current_match_id=v_match,status='playing',revision=revision+1 where id=room.id;
  return public.party_snapshot(room.id);
end;
$$;

create function public.game_advance(p_room_id uuid,p_match_id uuid,p_round_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare room public.party_rooms; m private.game_matches; r private.game_rounds;
  v_now timestamptz; v_eligible integer; v_present integer; v_submitted integer; v_valid integer; v_votes integer; v_changed boolean:=false;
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
  select count(*) into v_valid from private.game_entries e join private.game_players p
    on p.match_id=m.id and p.user_id=e.user_id where e.round_id=r.id and not p.forfeited
      and not exists(select 1 from private.game_challenges c where c.entry_id=e.id);
  select count(*) into v_votes from private.game_votes v join private.game_players p
    on p.match_id=m.id and p.user_id=v.voter_id where v.round_id=r.id and not p.forfeited;
  if (r.phase='review' and (v_now>=r.deadline or v_valid=0))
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

create function private.game_lock_round(p_round uuid) returns private.game_rounds
language plpgsql security definer set search_path='' as $$
declare r private.game_rounds; m private.game_matches; room public.party_rooms; v_room uuid;
begin
  select gm.room_id into v_room from private.game_rounds gr join private.game_matches gm on gm.id=gr.match_id where gr.id=p_round;
  select * into room from public.party_rooms where id=v_room for update;
  if auth.uid() is null or not private.party_is_member(v_room) then raise exception 'Join this room first.'; end if;
  select * into m from private.game_matches where id=room.current_match_id for update;
  select * into r from private.game_rounds where id=p_round for update;
  if m.id is distinct from r.match_id or m.status<>'active' or m.round_number is distinct from r.number then
    raise exception 'This round is no longer active.';
  end if;
  if not exists(select 1 from private.game_players where match_id=m.id and user_id=auth.uid() and not forfeited and (m.mode='battle' or lives>0)) then
    raise exception 'You are a spectator in this match.';
  end if;
  return r;
end;
$$;

create function public.game_reserve_upload(p_round_id uuid,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.game_rounds; u private.game_uploads; v_path text;
begin
  r:=private.game_lock_round(p_round_id);
  if r.phase<>'submission' or clock_timestamp()>=r.deadline then raise exception 'The photo submission deadline has passed or has not started.'; end if;
  if exists(select 1 from private.game_entries where round_id=r.id and user_id=auth.uid()) then raise exception 'Your photo is already locked in.'; end if;
  select * into u from private.game_uploads where user_id=auth.uid() and request_id=p_request_id;
  if found then
    if u.round_id<>r.id then raise exception 'This request belongs to another round.'; end if;
    return jsonb_build_object('id',u.id,'object_path',u.object_path);
  end if;
  if p_request_id is null then raise exception 'A request ID is required.'; end if;
  if (select count(*) from private.game_uploads where round_id=r.id and user_id=auth.uid())>=5 then raise exception 'Five upload attempts used for this round.'; end if;
  v_path:=r.match_id::text||'/'||r.id::text||'/'||gen_random_uuid()::text||'.jpg';
  insert into private.game_uploads(round_id,user_id,request_id,object_path)
    values(r.id,auth.uid(),p_request_id,v_path) returning * into u;
  insert into private.game_cleanup(object_path,due_at) values(v_path,clock_timestamp()+interval '1 hour');
  return jsonb_build_object('id',u.id,'object_path',u.object_path);
end;
$$;

create function public.game_upload_info(p_upload_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u private.game_uploads; r private.game_rounds;
begin
  select * into u from private.game_uploads where id=p_upload_id and user_id=auth.uid();
  if not found then raise exception 'Upload not found.'; end if;
  r:=private.game_lock_round(u.round_id);
  if u.submitted_at is null and (r.phase<>'submission' or clock_timestamp()>=r.deadline) then raise exception 'The submission deadline has passed.'; end if;
  return jsonb_build_object('id',u.id,'object_path',u.object_path,'validated',u.validated);
end;
$$;

-- Called only by the authenticated Edge Function's service-role client after decoding bytes.
create function public.game_upload_validated(p_upload_id uuid,p_width integer,p_height integer) returns void
language plpgsql security definer set search_path='' as $$
declare u private.game_uploads; r private.game_rounds; v_room uuid;
begin
  select gm.room_id into v_room from private.game_uploads gu join private.game_rounds gr on gr.id=gu.round_id join private.game_matches gm on gm.id=gr.match_id where gu.id=p_upload_id;
  perform 1 from public.party_rooms where id=v_room for update;
  select * into u from private.game_uploads where id=p_upload_id for update;
  select * into r from private.game_rounds where id=u.round_id;
  if u.id is null or r.phase<>'submission' or clock_timestamp()>=r.deadline then raise exception 'The submission deadline has passed.'; end if;
  if p_width is null or p_height is null or p_width<1 or p_height<1 or p_width::bigint*p_height>4000000 then raise exception 'Invalid image dimensions.'; end if;
  if not exists(select 1 from storage.objects where bucket_id='game-photos' and name=u.object_path
    and owner_id=u.user_id::text and (metadata->>'size')::bigint between 1 and 1048576
    and metadata->>'mimetype'='image/jpeg') then raise exception 'Photo file is missing or invalid.'; end if;
  update private.game_uploads set validated=true,width=p_width,height=p_height where id=u.id;
end;
$$;

create function public.game_submit(p_round_id uuid,p_upload_id uuid,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.game_rounds; u private.game_uploads; v_room uuid; v_entry private.game_entries;
begin
  -- Successful retries remain readable after this round has advanced.
  select * into u from private.game_uploads where id=p_upload_id and user_id=auth.uid() and request_id=p_request_id and round_id=p_round_id;
  if not found then raise exception 'This upload does not belong to you or this request.'; end if;
  select gm.room_id into v_room from private.game_rounds gr join private.game_matches gm on gm.id=gr.match_id where gr.id=p_round_id;
  perform 1 from public.party_rooms where id=v_room for update;
  if not private.party_is_member(v_room) then raise exception 'Join this room first.'; end if;
  select * into v_entry from private.game_entries where upload_id=u.id;
  if found then return public.party_snapshot(v_room); end if;
  r:=private.game_lock_round(p_round_id);
  if r.phase<>'submission' or clock_timestamp()>=r.deadline then raise exception 'The submission deadline has passed.'; end if;
  if not u.validated then raise exception 'Photo validation has not completed.'; end if;
  if not exists(select 1 from storage.objects where bucket_id='game-photos' and name=u.object_path and owner_id=auth.uid()::text) then raise exception 'The photo file is missing.'; end if;
  if exists(select 1 from private.game_entries where round_id=r.id and user_id=auth.uid()) then raise exception 'Your photo is already locked in.'; end if;
  insert into private.game_entries(round_id,user_id,upload_id) values(r.id,auth.uid(),u.id);
  update private.game_uploads set submitted_at=clock_timestamp() where id=u.id;
  -- Submitted media must survive until the finished/abandoned match's retention deadline.
  update private.game_cleanup set due_at='infinity' where object_path=u.object_path;
  update private.game_matches set last_action_at=clock_timestamp() where id=r.match_id;
  update public.party_rooms set revision=revision+1 where id=v_room;
  return public.game_advance(v_room,r.match_id,r.id);
end;
$$;

create function public.game_challenge(p_round_id uuid,p_entry_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.game_rounds; m private.game_matches; e private.game_entries;
begin
  r:=private.game_lock_round(p_round_id);
  select * into m from private.game_matches where id=r.match_id;
  if m.mode='battle' or r.phase<>'review' or clock_timestamp()>=r.deadline then raise exception 'Challenges are not open.'; end if;
  select * into e from private.game_entries where id=p_entry_id and round_id=r.id;
  if not found or e.user_id=auth.uid() then raise exception 'Choose another player''s submitted photo.'; end if;
  if exists(select 1 from private.game_players where match_id=m.id and user_id=e.user_id and forfeited) then raise exception 'That player left the match.'; end if;
  insert into private.game_challenges(entry_id,challenger_id) values(e.id,auth.uid()) on conflict(entry_id) do nothing;
  update private.game_matches set last_action_at=clock_timestamp() where id=m.id;
  update public.party_rooms set revision=revision+1 where id=m.room_id;
  return public.game_advance(m.room_id,m.id,r.id);
end;
$$;

create function public.game_vote(p_round_id uuid,p_entry_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.game_rounds; m private.game_matches; e private.game_entries; v_previous uuid;
begin
  r:=private.game_lock_round(p_round_id);
  select * into m from private.game_matches where id=r.match_id;
  select entry_id into v_previous from private.game_votes where round_id=r.id and voter_id=auth.uid();
  if v_previous=p_entry_id then return public.party_snapshot(m.room_id); end if;
  if m.mode<>'battle' or r.phase<>'voting' or clock_timestamp()>=r.deadline then raise exception 'Voting is closed.'; end if;
  if v_previous is not null then raise exception 'You already voted.'; end if;
  select * into e from private.game_entries where id=p_entry_id and round_id=r.id;
  if not found or e.user_id=auth.uid() or exists(select 1 from private.game_players where match_id=m.id and user_id=e.user_id and forfeited) then
    raise exception 'Choose another player''s photo.'; end if;
  insert into private.game_votes(round_id,voter_id,entry_id) values(r.id,auth.uid(),e.id);
  update private.game_matches set last_action_at=clock_timestamp() where id=m.id;
  update public.party_rooms set revision=revision+1 where id=m.room_id;
  return public.game_advance(m.room_id,m.id,r.id);
end;
$$;

create function public.game_media_access(p_entry_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or coalesce(cardinality(p_entry_ids),0)>40 then raise exception 'Invalid media request.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'object_path',u.object_path)),'[]')
    from private.game_entries e join private.game_uploads u on u.id=e.upload_id
    join private.game_rounds r on r.id=e.round_id join private.game_matches m on m.id=r.match_id
    join private.game_players p on p.match_id=m.id and p.user_id=e.user_id
    where e.id=any(p_entry_ids) and private.party_is_member(m.room_id)
      and (m.media_expires_at is null or clock_timestamp()<m.media_expires_at)
      and (r.settled_at is not null or not p.forfeited)
      and (e.user_id=auth.uid() or r.phase not in ('countdown','submission')));
end;
$$;

create function public.game_rematch(p_room_id uuid,p_match_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare room public.party_rooms;
begin
  select * into room from public.party_rooms where id=p_room_id for update;
  if auth.uid() is null or room.host_id is distinct from auth.uid() or not private.party_is_member(room.id) then raise exception 'Only the host can request a rematch.'; end if;
  if room.current_match_id is null and room.status='lobby' then return public.party_snapshot(room.id); end if;
  if room.current_match_id is distinct from p_match_id or room.status<>'finished' then raise exception 'Finish the current match first.'; end if;
  update public.party_rooms set status='lobby',current_match_id=null,expires_at=clock_timestamp()+interval '24 hours',revision=revision+1 where id=room.id;
  update public.party_members set ready=false where room_id=room.id;
  return public.party_snapshot(room.id);
end;
$$;

create or replace function public.party_settings(p_room_id uuid,p_timer integer,p_lives integer,p_rounds integer)
returns void language plpgsql security definer set search_path='' as $$
declare room public.party_rooms;
begin
  select * into room from public.party_rooms where id=p_room_id for update;
  if auth.uid() is null or room.host_id is distinct from auth.uid() or not private.party_is_member(room.id) then raise exception 'Only the host can change settings.'; end if;
  if room.status<>'lobby' or room.expires_at<=clock_timestamp() then raise exception 'Settings are locked during a match or after expiry.'; end if;
  if p_timer is null or p_lives is null or p_rounds is null or p_timer not in(15,30,60) or p_lives not in(1,3,5) or p_rounds not in(1,3,5) then raise exception 'Choose valid game settings.'; end if;
  update public.party_rooms set timer=p_timer,lives=p_lives,rounds=p_rounds,revision=revision+1 where id=room.id;
  update public.party_members set ready=(user_id=room.host_id) where room_id=room.id;
end;
$$;

create or replace function public.party_leave(p_room_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare room public.party_rooms; m private.game_matches; r private.game_rounds; v_next uuid;
begin
  select * into room from public.party_rooms where id=p_room_id for update;
  if auth.uid() is null or not private.party_is_member(room.id) then return; end if;
  if room.current_match_id is not null and room.status='playing' then
    select * into m from private.game_matches where id=room.current_match_id for update;
    select * into r from private.game_rounds where match_id=m.id and number=m.round_number for update;
    update private.game_players set forfeited=true,lives=0 where match_id=m.id and user_id=auth.uid();
    -- Accepted challenges remain effective, but forfeited players' votes no longer count.
    perform public.game_advance(room.id,m.id,r.id);
  end if;
  delete from public.party_members where room_id=room.id and user_id=auth.uid();
  select user_id into v_next from public.party_members where room_id=room.id order by joined_at,user_id limit 1;
  update public.party_rooms set status=case when v_next is null then 'closed' else status end,
    host_id=case when host_id=auth.uid() then coalesce(v_next,host_id) else host_id end,revision=revision+1 where id=room.id;
  if v_next is null and room.current_match_id is not null then perform private.game_finish(room.current_match_id,true); end if;
end;
$$;

-- Only reserved JPEGs may be inserted; players cannot overwrite any stored file.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values('game-photos','game-photos',false,1048576,array['image/jpeg']);
create function private.game_can_upload(p_path text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists(
    select 1 from private.game_uploads u join private.game_rounds r on r.id=u.round_id
    join private.game_matches m on m.id=r.match_id join public.party_rooms room on room.current_match_id=m.id
    join private.game_players p on p.match_id=m.id and p.user_id=u.user_id
    where u.object_path=p_path and u.user_id=auth.uid() and u.submitted_at is null
      and r.phase='submission' and clock_timestamp()<r.deadline and m.status='active'
      and m.round_number=r.number and not p.forfeited and (m.mode='battle' or p.lives>0)
      and private.party_is_member(room.id));
$$;
create policy "Upload only a reserved game photo" on storage.objects for insert to authenticated
  with check(bucket_id='game-photos' and owner_id=auth.uid()::text and private.game_can_upload(name));
-- No opponent SELECT/list policy: the Edge Function authorizes and signs individual entries.
create policy "Read own game uploads" on storage.objects for select to authenticated
  using(bucket_id='game-photos' and owner_id=auth.uid()::text);

create function public.game_cleanup_claim(p_token text,p_limit integer default 100) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m record; v_rows jsonb;
begin
  if p_token is null or p_token is distinct from (select value from private.game_config where key='cleanup_token') then raise exception 'Cleanup authorization failed.'; end if;
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'Invalid batch size.'; end if;
  -- Always lock the room first, as gameplay mutations do.
  for m in select id,room_id from private.game_matches where status='active' and last_action_at<clock_timestamp()-interval '24 hours' loop
    perform 1 from public.party_rooms where id=m.room_id for update;
    if exists(select 1 from private.game_matches where id=m.id and status='active' and last_action_at<clock_timestamp()-interval '24 hours') then
      perform private.game_finish(m.id,true);
    end if;
  end loop;
  with due as (
    select object_path from private.game_cleanup where completed_at is null and due_at<=clock_timestamp()
      and (claimed_until is null or claimed_until<clock_timestamp()) order by due_at limit p_limit for update skip locked
  ), claimed as (
    update private.game_cleanup q set claimed_until=clock_timestamp()+interval '5 minutes',attempts=attempts+1
      from due where q.object_path=due.object_path returning q.object_path
  ) select coalesce(jsonb_agg(object_path),'[]') into v_rows from claimed;
  return v_rows;
end;
$$;
create function public.game_cleanup_complete(p_token text,p_path text,p_error text default null) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_token is null or p_token is distinct from (select value from private.game_config where key='cleanup_token') then raise exception 'Cleanup authorization failed.'; end if;
  update private.game_cleanup set completed_at=case when p_error is null then clock_timestamp() else null end,
    last_error=left(p_error,500),claimed_until=null,
    due_at=case when p_error is null then due_at else clock_timestamp()+interval '15 minutes' end
    where object_path=p_path and completed_at is null;
end;
$$;

-- Default EXECUTE is PUBLIC even for functions in a private schema: explicitly restrict it.
revoke all on function private.game_new_round(uuid,integer),private.game_finish(uuid,boolean),
  private.game_settle(uuid),private.game_lock_round(uuid),private.game_can_upload(text) from public,anon,authenticated;
grant execute on function private.game_can_upload(text) to authenticated;
revoke all on function public.game_snapshot(uuid),public.game_start(uuid,bigint,uuid),public.game_advance(uuid,uuid,uuid),
  public.game_reserve_upload(uuid,uuid),public.game_upload_info(uuid),public.game_submit(uuid,uuid,uuid),
  public.game_challenge(uuid,uuid),public.game_vote(uuid,uuid),public.game_media_access(uuid[]),public.game_rematch(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.game_snapshot(uuid),public.game_start(uuid,bigint,uuid),public.game_advance(uuid,uuid,uuid),
  public.game_reserve_upload(uuid,uuid),public.game_upload_info(uuid),public.game_submit(uuid,uuid,uuid),
  public.game_challenge(uuid,uuid),public.game_vote(uuid,uuid),public.game_media_access(uuid[]),public.game_rematch(uuid,uuid)
  to authenticated;
revoke all on function public.game_upload_validated(uuid,integer,integer),public.game_cleanup_claim(text,integer),
  public.game_cleanup_complete(text,text,text) from public,anon,authenticated;
grant execute on function public.game_upload_validated(uuid,integer,integer),public.game_cleanup_claim(text,integer),
  public.game_cleanup_complete(text,text,text) to service_role;

commit;
