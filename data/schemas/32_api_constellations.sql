-- ORBICA — constellations: an overview of every fleet, and one fleet's profile.
CREATE OR REPLACE FUNCTION public.api_constellations_overview() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.in_orbit DESC, x.n DESC), '[]'::json) FROM (
    SELECT s.constellation AS name, count(*) AS n,
           count(*) FILTER (WHERE s.reentry_date IS NULL) AS in_orbit,
           mode() WITHIN GROUP (ORDER BY s.operator_name) AS operator,
           mode() WITHIN GROUP (ORDER BY s.owner_code) AS owner,
           mode() WITHIN GROUP (ORDER BY s.orbit_type) AS orbit,
           round(avg((s.altitude_periapsis_km + s.altitude_apoapsis_km) / 2) FILTER (WHERE s.reentry_date IS NULL))::int AS alt_km,
           min(s.launch_date) AS first_launch, max(s.launch_date) AS last_launch,
           (array_agg(s.image_url) FILTER (WHERE s.image_url IS NOT NULL))[1] AS image_url
      FROM satellites s WHERE s.constellation IS NOT NULL
     GROUP BY s.constellation HAVING count(*) >= 3) x
$fn$;

CREATE OR REPLACE FUNCTION public.api_constellation_profile(p1 text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  WITH m AS (SELECT * FROM satellites WHERE lower(constellation) = lower(p1))
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM m) THEN NULL ELSE json_build_object(
    'name', (SELECT constellation FROM m LIMIT 1),
    'stats', json_build_object(
      'total', (SELECT count(*) FROM m),
      'in_orbit', (SELECT count(*) FROM m WHERE reentry_date IS NULL),
      'reentered', (SELECT count(*) FROM m WHERE reentry_date IS NOT NULL),
      'first', (SELECT min(launch_date) FROM m),
      'last', (SELECT max(launch_date) FROM m),
      'alt_km', (SELECT round(avg((altitude_periapsis_km + altitude_apoapsis_km) / 2))::int FROM m WHERE reentry_date IS NULL),
      'shells', (SELECT json_agg(t) FROM (SELECT round(inclination_deg)::int AS deg, count(*) AS n FROM m WHERE reentry_date IS NULL AND inclination_deg IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 6) t)),
    'operators', (SELECT json_agg(t) FROM (SELECT operator_name AS name, count(*) AS n FROM m WHERE operator_name IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 5) t),
    'years', (SELECT json_object_agg(y, n) FROM (SELECT extract(year FROM launch_date)::int AS y, count(*) AS n FROM m WHERE launch_date IS NOT NULL GROUP BY 1) t),
    'image', (SELECT row_to_json(t) FROM (SELECT image_url, wikipedia_url, name FROM m WHERE image_url IS NOT NULL OR wikipedia_url IS NOT NULL ORDER BY (image_url IS NOT NULL) DESC, launch_date LIMIT 1) t),
    'description', (SELECT description FROM m WHERE length(description) > 80 ORDER BY launch_date LIMIT 1),
    'members', (SELECT json_agg(t ORDER BY t.launch_date DESC NULLS LAST) FROM (
        SELECT slug, name, norad_id, launch_date, reentry_date, round((altitude_periapsis_km + altitude_apoapsis_km) / 2)::int AS alt_km, inclination_deg
          FROM m WHERE slug IS NOT NULL ORDER BY launch_date DESC NULLS LAST LIMIT 120) t)
  ) END
$fn$;
REVOKE ALL ON FUNCTION public.api_constellations_overview(), public.api_constellation_profile(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_constellations_overview(), public.api_constellation_profile(text) TO anon;
NOTIFY pgrst, 'reload schema';
