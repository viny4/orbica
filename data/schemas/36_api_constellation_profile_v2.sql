-- Constellation profile v2: adds what the page needs to explain itself.
--   altitudes   in-orbit members per 50 km band (shows shells and satellites
--               still climbing after launch)
--   recent      launched / re-entered in the last 30 and 365 days
--   period_min  typical orbital period of in-orbit members
--   updated_at  newest record update (data freshness)
--   working     in orbit and operational per CelesTrak's status code
--   operators   merged case-insensitively ("SpaceX" / "Spacex" were two rows)
--   description only when it describes the constellation, not one member
--               ("STARLINK-35 is a SpaceX…" was shown as the mission)
-- Rollback: re-apply 32_api_constellations.sql.

CREATE OR REPLACE FUNCTION public.api_constellation_profile(p1 text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  WITH m AS (SELECT * FROM satellites WHERE lower(constellation) = lower(p1)),
  live AS (SELECT *, (altitude_periapsis_km + altitude_apoapsis_km) / 2 AS alt FROM m WHERE reentry_date IS NULL)
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM m) THEN NULL ELSE json_build_object(
    'name', (SELECT constellation FROM m LIMIT 1),
    'stats', json_build_object(
      'total', (SELECT count(*) FROM m),
      'in_orbit', (SELECT count(*) FROM live),
      -- CelesTrak operational status: + working, P partly, B backup, S spare, X extended
      'working', (SELECT count(*) FROM live WHERE ops_status IN ('+', 'P', 'B', 'S', 'X')),
      'not_working', (SELECT count(*) FROM live WHERE ops_status = '-'),
      'reentered', (SELECT count(*) FROM m WHERE reentry_date IS NOT NULL),
      'first', (SELECT min(launch_date) FROM m),
      'last', (SELECT max(launch_date) FROM m),
      'alt_km', (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY alt))::int FROM live WHERE alt IS NOT NULL),
      'period_min', (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY period_minutes)::numeric, 1) FROM live WHERE period_minutes IS NOT NULL),
      'shells', (SELECT json_agg(t) FROM (SELECT round(inclination_deg)::int AS deg, count(*) AS n FROM live WHERE inclination_deg IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 6) t)),
    'altitudes', (SELECT json_agg(t ORDER BY t.km) FROM (
        SELECT (floor(alt / 50) * 50)::int AS km, count(*) AS n FROM live WHERE alt IS NOT NULL AND alt < 40000 GROUP BY 1) t),
    'recent', json_build_object(
      'launched_30d', (SELECT count(*) FROM m WHERE launch_date > current_date - 30),
      'reentered_30d', (SELECT count(*) FROM m WHERE reentry_date > current_date - 30),
      'launched_365d', (SELECT count(*) FROM m WHERE launch_date > current_date - 365),
      'reentered_365d', (SELECT count(*) FROM m WHERE reentry_date > current_date - 365)),
    'updated_at', (SELECT max(updated_at) FROM m),
    'operators', (SELECT json_agg(t) FROM (SELECT max(operator_name) AS name, count(*) AS n FROM m WHERE operator_name IS NOT NULL GROUP BY lower(operator_name) ORDER BY 2 DESC LIMIT 5) t),
    'years', (SELECT json_object_agg(y, n) FROM (SELECT extract(year FROM launch_date)::int AS y, count(*) AS n FROM m WHERE launch_date IS NOT NULL GROUP BY 1) t),
    'image', (SELECT row_to_json(t) FROM (SELECT image_url, wikipedia_url, name FROM m WHERE image_url IS NOT NULL OR wikipedia_url IS NOT NULL ORDER BY (image_url IS NOT NULL) DESC, launch_date LIMIT 1) t),
    'description', (SELECT description FROM m WHERE length(description) > 80 AND description NOT ILIKE (name || ' %') ORDER BY launch_date LIMIT 1),
    'members', (SELECT json_agg(t ORDER BY t.launch_date DESC NULLS LAST) FROM (
        SELECT slug, name, norad_id, launch_date, reentry_date, round((altitude_periapsis_km + altitude_apoapsis_km) / 2)::int AS alt_km, inclination_deg
          FROM m WHERE slug IS NOT NULL ORDER BY launch_date DESC NULLS LAST LIMIT 120) t)
  ) END
$fn$;
REVOKE ALL ON FUNCTION public.api_constellation_profile(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_constellation_profile(text) TO anon;
NOTIFY pgrst, 'reload schema';
