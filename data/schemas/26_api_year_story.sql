-- ORBICA — everything a year page needs, in one call.
--
-- The year page tells the year's story (a calendar of every launch day, who
-- flew, which rockets flew for the first time, what failed) and filters the
-- list from any of those, so it needs the whole year at once rather than an
-- infinite scroll. The busiest years are ~370 launches, so that's one modest
-- response. `debut` marks a vehicle's first-ever flight.

CREATE OR REPLACE FUNCTION public.api_year_story(p1 integer) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  WITH firsts AS (
    SELECT rocket_id, min(launch_time) AS t
      FROM launch_events
     WHERE outcome <> 'upcoming' AND rocket_id IS NOT NULL
     GROUP BY rocket_id
  ), yr AS (
    SELECT le.id, le.name, le.mission_name, le.launch_time, le.outcome, le.mission_patch_url,
           left(le.failure_reason, 300) AS failure_reason, le.orbit_achieved,
           rv.name AS rocket_name, rv.slug AS rocket_slug,
           a.name AS agency_name, a.abbrev AS agency_abbrev, a.slug AS agency_slug, a.country_code,
           ls.name AS pad_name,
           (le.outcome <> 'upcoming' AND f.t = le.launch_time) AS debut
      FROM launch_events le
      LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
      LEFT JOIN agencies a ON a.id = le.agency_id
      LEFT JOIN launch_sites ls ON ls.id = le.launch_site_id
      LEFT JOIN firsts f ON f.rocket_id = le.rocket_id
     WHERE le.launch_year = p1
  )
  SELECT json_build_object(
    'year', p1,
    'launches', COALESCE((SELECT json_agg(row_to_json(yr) ORDER BY yr.launch_time) FROM yr), '[]'::json),
    'prev_flown', (SELECT count(*) FROM launch_events WHERE launch_year = p1 - 1 AND outcome <> 'upcoming'),
    'first_year', (SELECT min(launch_year) FROM launch_events),
    'last_year', (SELECT max(launch_year) FROM launch_events)
  )
$fn$;

REVOKE ALL ON FUNCTION public.api_year_story(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_year_story(integer) TO anon;

NOTIFY pgrst, 'reload schema';
