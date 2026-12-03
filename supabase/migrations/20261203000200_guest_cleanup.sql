begin;

-- Keep room and match history after the guest who created or hosted it is removed.
alter table public.party_rooms alter column created_by drop not null;
alter table public.party_rooms alter column host_id drop not null;

create function private.cleanup_expired_guests(p_limit integer default 100)
returns integer language plpgsql security definer set search_path = '' as $$
declare candidate record; removed integer := 0;
begin
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'Invalid guest cleanup batch size.';
  end if;

  for candidate in
    select u.id from auth.users u
    where u.is_anonymous is true
      and u.created_at < clock_timestamp() - interval '1 day'
      -- Protect accounts being upgraded, including pending email changes.
      and nullif(btrim(u.email), '') is null
      and nullif(btrim(u.email_change), '') is null
      and nullif(btrim(u.phone), '') is null
      and nullif(btrim(u.phone_change), '') is null
      -- Storage objects must be removed through the Storage API first.
      and not exists (select 1 from storage.objects o where o.owner_id = u.id::text)
      -- Never remove a member, creator, or host of a live room or match.
      and not exists (
        select 1 from public.party_rooms r
        where (r.created_by = u.id or r.host_id = u.id or exists (
          select 1 from public.party_members pm where pm.room_id = r.id and pm.user_id = u.id
        )) and ((r.status = 'lobby' and r.expires_at > clock_timestamp()) or exists (
          select 1 from private.game_matches m where m.room_id = r.id and m.status = 'active'
        ))
      )
    order by u.created_at, u.id
    limit p_limit for update of u skip locked
  loop
    begin
      -- Recheck under room locks so a match or room cannot become active
      -- between selecting a candidate and clearing historical references.
      perform 1 from public.party_rooms r
      where r.created_by = candidate.id or r.host_id = candidate.id or exists (
        select 1 from public.party_members pm where pm.room_id = r.id and pm.user_id = candidate.id
      ) order by r.id for update;
      if exists (
        select 1 from public.party_rooms r
        where (r.created_by = candidate.id or r.host_id = candidate.id or exists (
          select 1 from public.party_members pm where pm.room_id = r.id and pm.user_id = candidate.id
        )) and ((r.status = 'lobby' and r.expires_at > clock_timestamp()) or exists (
          select 1 from private.game_matches m where m.room_id = r.id and m.status = 'active'
        ))
      ) or exists (select 1 from storage.objects o where o.owner_id = candidate.id::text) then
        continue;
      end if;
      update public.party_rooms set
        created_by = case when created_by = candidate.id then null else created_by end,
        host_id = case when host_id = candidate.id then null else host_id end
      where created_by = candidate.id or host_id = candidate.id;
      delete from auth.users where id = candidate.id and is_anonymous is true
        and nullif(btrim(email), '') is null and nullif(btrim(email_change), '') is null
        and nullif(btrim(phone), '') is null and nullif(btrim(phone_change), '') is null;
      if found then removed := removed + 1; end if;
    exception when foreign_key_violation then
      -- A remaining reference must not prevent other guests from being cleaned up.
      raise notice 'Guest % could not be removed due to a remaining reference.', candidate.id;
    end;
  end loop;
  return removed;
end;
$$;
revoke all on function private.cleanup_expired_guests(integer) from public, anon, authenticated;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('ihunt-guest-cleanup', '*/15 * * * *', 'select private.cleanup_expired_guests(100);');
commit;
