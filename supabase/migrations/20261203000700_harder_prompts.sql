-- Add harder photo challenges to the multiplayer Hard and Mixed modes.
begin;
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
      'Find something orange.',
      'Find something round.',
      'Find something that makes you smile.',
      'Find something red.',
      'Find a flower.',
      'Find a tree.',
      'Find a mountain.',
      'Find a building.',
      'Find a street sign.',
      'Find a book.',
      'Find a dog.',
      'Find a table.',
      'Find a car.',
      'Find an instrument.',
      'Find a fruit.',
      'Find a cup.',
      'Find a chair.',
      'Find a window.',
      'Find a door.',
      'Find a hat.',
      'Find a backpack.',
      'Find a clock.',
      'Find a bicycle.',
      'Find a green leaf.',
      'Find a lamp.',
      'Find a spoon.',
      'Find a pillow.',
      'Find a bottle.',
      'Find a blue object.',
      'Find something yellow.']
    when 'medium' then array[
      'Find something made of wood.',
      'Find something with a face on it.',
      'Find something with writing on it.',
      'Find something shiny.',
      'Find two things that are the same color.',
      'Find something you use every day.',
      'Find something with wheels.',
      'Find a bird.',
      'Find something soft.',
      'Find something with stripes.',
      'Find something you could eat for breakfast.',
      'Find a number somewhere.',
      'Find something that is taller than you.',
      'Find something with a handle.',
      'Find a pair of shoes.',
      'Find something with a zipper.',
      'Find something with a label.',
      'Find a stack of three objects.',
      'Find something transparent.',
      'Find something shaped like a heart.',
      'Find something made of metal.',
      'Find something with buttons.',
      'Find a plant in a container.',
      'Find two objects of different sizes.',
      'Find something that casts a shadow.',
      'Find something with a curved edge.',
      'Find a picture of an animal.',
      'Find something with a lid.',
      'Find something with a colorful pattern.',
      'Find something used for drawing.']
    else array[
      'Photograph a bridge with no cars on it.',
      'Find a building with a tower or turret that makes it look like a castle.',
      'Find a stone archway with a path visible through it.',
      'Photograph an outdoor staircase with at least ten steps and nobody on it.',
      'Find a clock mounted on the outside of a building.',
      'Photograph a building reflected in a pond, fountain, or puddle.',
      'Find a statue overlooking a body of water.',
      'Find a tree growing through a gap in a stone or brick wall.',
      'Find the year a building was built carved into its exterior.',
      'Photograph a mural that wraps around the corner of a building.',
      'Find a gazebo or pavilion with a pointed roof.',
      'Photograph a building framed by two trees in a single shot.',
      'Find a reflection of yourself.',
      'Find three of the same thing in one shot.',
      'Find something older than you.',
      'Find a shadow that looks like something else.',
      'Find something with a repeating pattern.',
      'Find something that is both blue and round.',
      'Find something that could fit in your pocket but isn''t.',
      'Find something that tells you the time.',
      'Find something you would find in a toolbox.',
      'Find a perfectly straight line.',
      'Find something that has more than five colors.',
      'Find something that is hiding in plain sight.',
      'Find a symbol or logo you can name.',
      'Find something that makes noise.',
      'Find something that has been recycled or reused.',
      'Find a reflection in a window.',
      'Find a triangle inside a circle.',
      'Find four different colors in one photo.',
      'Find something with both numbers and letters.',
      'Find two objects that make a matching pair.',
      'Find something with a natural pattern.',
      'Find three objects arranged from smallest to largest.',
      'Find something that is both wooden and painted.',
      'Find something with a pattern of dots.',
      'Find an object reflected in a mirror.',
      'Find something with more than one handle.',
      'Find two different textures in one photo.',
      'Find a square next to something round.',
      'Find something that shows a date.',
      'Find a line of at least four objects.']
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

commit;
