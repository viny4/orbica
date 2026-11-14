-- ORBICA — "On this day" means earlier years.
--
-- Both on-this-day functions matched launches by month and day only, newest
-- first, so the current year's launches (and far-future placeholders that
-- share the date, e.g. a 2029-12-31 "NET") led the list. Now they only
-- return launches from years before the current one. The timeline version
-- also returns the patch and a short description for the one-at-a-time card.

CREATE OR REPLACE FUNCTION public.api_timeline_on_this_day(p1 integer) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE((SELECT json_agg(row_to_json(l))
    FROM (
      SELECT le.id, le.name, le.mission_name, le.launch_time, le.launch_year, le.outcome,
             le.orbit_achieved, le.mission_patch_url, left(le.mission_description, 260) AS mission_description,
             rv.id AS rocket_id, rv.slug AS rocket_slug, rv.name AS rocket_name,
             a.id  AS agency_id, a.slug AS agency_slug, a.name AS agency_name, a.abbrev AS agency_abbrev
        FROM launch_events le
        LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
        LEFT JOIN agencies a ON a.id = le.agency_id
       WHERE le.launch_time < date_trunc('year', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
         AND extract(month FROM le.launch_time AT TIME ZONE 'UTC') = extract(month FROM NOW() AT TIME ZONE 'UTC')
         AND extract(day   FROM le.launch_time AT TIME ZONE 'UTC') = extract(day   FROM NOW() AT TIME ZONE 'UTC')
       ORDER BY le.launch_time DESC
       LIMIT $1
    ) l), '[]'::json)
$fn$;

CREATE OR REPLACE FUNCTION public.api_on_this_day(p1 text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE((SELECT json_agg(row_to_json(l) ORDER BY l.launch_time DESC)
    FROM (
      SELECT le.id, le.name, le.mission_name, le.launch_time, le.launch_year,
             le.outcome, rv.name AS rocket_name, a.name AS agency_name
        FROM launch_events le
        LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
        LEFT JOIN agencies a ON a.id = le.agency_id
       WHERE to_char(le.launch_time AT TIME ZONE 'UTC', 'MM-DD') = $1
         AND le.launch_time < date_trunc('year', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    ) l), '[]'::json)
$fn$;

GRANT EXECUTE ON FUNCTION public.api_timeline_on_this_day(integer) TO anon;
GRANT EXECUTE ON FUNCTION public.api_on_this_day(text) TO anon;

NOTIFY pgrst, 'reload schema';
