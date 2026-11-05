-- Apply AFTER the multiplayer migration AND deployment of the game-media Edge Function.
-- This public URL identifies the existing iHunt project; it is not a credential.
begin;
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
insert into private.game_config(key,value) values
  ('project_url','https://ufjbitbrlmwdkmkyxpcn.supabase.co'),
  ('media_function','rapid-api') -- Existing deployment name in this project.
  on conflict(key) do update set value=excluded.value;

create or replace function private.game_invoke_cleanup() returns void
language plpgsql security definer set search_path='' as $$
declare v_url text; v_token text; v_function text;
begin
  select value into v_url from private.game_config where key='project_url';
  select value into v_token from private.game_config where key='cleanup_token';
  select value into v_function from private.game_config where key='media_function';
  perform net.http_post(
    url:=v_url||'/functions/v1/'||v_function,
    headers:=jsonb_build_object('Content-Type','application/json','x-cleanup-token',v_token),
    body:='{"action":"cleanup"}'::jsonb,
    timeout_milliseconds:=120000
  );
end;
$$;
revoke all on function private.game_invoke_cleanup() from public,anon,authenticated;
select cron.schedule('ihunt-photo-cleanup','*/15 * * * *','select private.game_invoke_cleanup();');
commit;
