begin;

-- Keep normal results brief, and settle unanimous skips without showing results.
do $$
declare definition text; updated text;
begin
  select pg_get_functiondef('private.game_settle(uuid)'::regprocedure) into definition;
  updated := replace(definition, 'interval ''8 seconds''', 'interval ''5 seconds''');
  if updated=definition then raise exception 'Could not update summary duration'; end if;
  execute updated;

  select pg_get_functiondef('public.game_advance(uuid,uuid,uuid)'::regprocedure) into definition;
  updated := replace(definition,
    'perform private.game_settle(r.id); v_changed:=true;',
    'perform private.game_settle(r.id); v_changed:=true;
    if r.phase=''review'' and private.game_review_all_ready(r.id,m.id) then
      select count(*) into v_eligible from private.game_players
        where match_id=m.id and not forfeited and lives>0;
      if v_eligible<=1 then perform private.game_finish(m.id);
      else perform private.game_new_round(m.id,m.round_number+1); end if;
    end if;');
  if updated=definition then raise exception 'Could not update skipped summary transition'; end if;
  execute updated;

  -- Expose protection for each visible entry so every client previews the same life loss.
  select pg_get_functiondef('public.game_snapshot(uuid)'::regprocedure) into definition;
  updated := replace(definition, '''rejected'',exists(',
    '''shielded'',exists(select 1 from private.game_powerups pu where pu.match_id=m.id and pu.user_id=e.user_id and pu.used_round=r.number and pu.powerup=''shield''),''rejected'',exists(');
  if updated=definition then raise exception 'Could not expose entry protection'; end if;
  execute updated;
end;
$$;

commit;
