-- Allow a user to remove an accepted friendship without exposing the
-- friend_requests table to the client.
create or replace function public.friend_remove(p_user_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Sign in before removing friends.';
  end if;
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'Choose a different friend.';
  end if;
  if not private.are_friends(v_uid, p_user_id) then
    raise exception 'You are not friends with this explorer.';
  end if;

  delete from public.friend_requests
  where status = 'accepted'
    and (
      (requester_id = v_uid and recipient_id = p_user_id)
      or (requester_id = p_user_id and recipient_id = v_uid)
    );
end;
$$;

revoke all on function public.friend_remove(uuid) from public, anon;
grant execute on function public.friend_remove(uuid) to authenticated;
