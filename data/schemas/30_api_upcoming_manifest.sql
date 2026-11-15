-- ORBICA — the upcoming launches page, with what makes each launch visual:
-- the launch / rocket photo, mission patch, weather, whether a webcast is
-- listed, and links to the rocket, provider and pad pages.

CREATE OR REPLACE FUNCTION public.api_upcoming_manifest(p1 integer) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.launch_time), '[]'::json) FROM (
    SELECT le.id, le.name, le.mission_name, le.launch_time, le.mission_type, left(le.mission_description, 320) AS mission_description,
           le.mission_patch_url, COALESCE(le.image_url, rv.image_url) AS image_url, le.weather_probability,
           (le.webcasts IS NOT NULL AND jsonb_array_length(le.webcasts) > 0) AS has_webcast,
           le.pad_lat, le.pad_lng,
           rv.name AS rocket_name, rv.slug AS rocket_slug, a.name AS agency_name, a.slug AS agency_slug, a.logo_url AS agency_logo,
           ls.id AS site_id, ls.name AS site_name, ls.country_code
      FROM launch_events le
      LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
      LEFT JOIN agencies a ON a.id = le.agency_id
      LEFT JOIN launch_sites ls ON ls.id = le.launch_site_id
     WHERE le.outcome = 'upcoming' AND le.launch_time > NOW()
     ORDER BY le.launch_time
     LIMIT LEAST(GREATEST(p1, 1), 100)) x
$fn$;
REVOKE ALL ON FUNCTION public.api_upcoming_manifest(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_upcoming_manifest(integer) TO anon;
NOTIFY pgrst, 'reload schema';
