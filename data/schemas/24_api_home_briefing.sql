-- ORBICA — everything the homepage needs, in one call.
--
-- The redesigned homepage tells a few live stories instead of listing tables:
-- how many objects are tracked right now, the next launch (with its pad, so
-- the globe can fly there), the closest upcoming conjunction and the next
-- object falling back to Earth (with NORAD ids, so the globe can find them),
-- the most recent flight with a recorded timeline and a webcast (the real
-- launch video, with its timeline as jump points),
-- and a few "on this day" launches. One request instead of seven.

CREATE OR REPLACE FUNCTION public.api_home_briefing() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT json_build_object(
    'live_objects', (SELECT count(DISTINCT satellite_id) FROM tle_snapshots
                      WHERE captured_at > NOW() - INTERVAL '2 days'),

    'next_launch', (SELECT row_to_json(n) FROM (
        SELECT le.id, le.name, le.mission_name, le.launch_time, le.mission_patch_url,
               le.pad_lat, le.pad_lng, le.weather_probability,
               rv.name AS rocket_name, ls.name AS pad_name, a.name AS agency_name
          FROM launch_events le
          LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
          LEFT JOIN launch_sites ls ON ls.id = le.launch_site_id
          LEFT JOIN agencies a ON a.id = le.agency_id
         WHERE le.outcome = 'upcoming' AND le.launch_time > NOW()
         ORDER BY le.launch_time
         LIMIT 1) n),

    'conjunction', (SELECT row_to_json(c) FROM (
        SELECT c.sat_a_name, c.sat_b_name, sa.slug AS sat_a_slug, sb.slug AS sat_b_slug,
               sa.norad_id AS norad_a, sb.norad_id AS norad_b, c.tca, c.miss_km, c.rel_speed_kms
          FROM conjunctions c
          LEFT JOIN satellites sa ON sa.id = c.sat_a_id
          LEFT JOIN satellites sb ON sb.id = c.sat_b_id
         WHERE c.tca > NOW()
         ORDER BY c.miss_km
         LIMIT 1) c),

    'reentry', (SELECT row_to_json(r) FROM (
        SELECT r.name, s.slug, s.norad_id, r.perigee_km, r.est_days
          FROM reentries r
          JOIN satellites s ON s.id = r.satellite_id
         WHERE r.status = 'imminent'
         ORDER BY r.est_days NULLS LAST, r.perigee_km
         LIMIT 1) r),

    'featured_flight', (SELECT row_to_json(f) FROM (
        SELECT le.id, le.name, le.mission_name, le.launch_time, le.mission_patch_url, le.outcome,
               json_build_object('name', rv.name, 'height_m', rv.height_m, 'diameter_m', rv.diameter_m,
                                 'stages', rv.stages, 'thrust_kn', rv.thrust_kn, 'reusable', rv.reusable) AS rocket,
               (SELECT json_agg(json_build_object('t', e.t_offset_s, 'abbrev', e.abbrev, 'description', e.description)
                                ORDER BY e.t_offset_s, e.seq)
                  FROM launch_timeline_events e WHERE e.launch_id = le.id) AS timeline,
               -- liftoff_s: where lift-off falls in the video, from the stream's
               -- logged start. Only streams logged 3-75 min before lift-off are
               -- trusted (official SpaceX ones are often logged after it).
               json_build_object('url', wc.v->>'url', 'title', wc.v->>'title',
                                 'liftoff_s', extract(epoch FROM le.launch_time - (wc.v->>'start')::timestamptz)::int) AS video
          FROM (SELECT launch_id FROM launch_timeline_events
                 WHERE t_offset_s >= 0
                 GROUP BY launch_id HAVING count(*) >= 6) has_tl   -- ~500 launches, not all 8k
          JOIN launch_events le ON le.id = has_tl.launch_id
          JOIN rocket_vehicles rv ON rv.id = le.rocket_id
          CROSS JOIN LATERAL (
                SELECT w.v FROM jsonb_array_elements(COALESCE(le.webcasts, '[]'::jsonb)) WITH ORDINALITY w(v, i)
                 WHERE w.v->>'url' ~ '(youtube\.com|youtu\.be)/'
                   AND (w.v->>'start')::timestamptz BETWEEN le.launch_time - INTERVAL '75 minutes'
                                                        AND le.launch_time - INTERVAL '3 minutes'
                 ORDER BY w.i LIMIT 1) wc
         WHERE le.launch_time < NOW() AND le.outcome = 'success'
         ORDER BY le.launch_time DESC
         LIMIT 1) f),

    'on_this_day', COALESCE((SELECT json_agg(row_to_json(d)) FROM (
        SELECT le.id, le.name, le.mission_name, le.launch_time, le.launch_year, le.outcome,
               le.mission_patch_url, left(le.mission_description, 260) AS mission_description,
               rv.name AS rocket_name, a.name AS agency_name
          FROM launch_events le
          LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
          LEFT JOIN agencies a ON a.id = le.agency_id
         WHERE le.launch_time < date_trunc('year', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'  -- earlier years only
           AND extract(month FROM le.launch_time AT TIME ZONE 'UTC') = extract(month FROM NOW() AT TIME ZONE 'UTC')
           AND extract(day FROM le.launch_time AT TIME ZONE 'UTC') = extract(day FROM NOW() AT TIME ZONE 'UTC')
         ORDER BY (le.mission_description IS NOT NULL) DESC, le.launch_time
         LIMIT 8) d), '[]'::json)
  )
$fn$;

REVOKE ALL ON FUNCTION public.api_home_briefing() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_home_briefing() TO anon;

NOTIFY pgrst, 'reload schema';
