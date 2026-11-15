-- ORBICA — one call per entity page: rockets, agencies, launch sites.
--
-- The redesigned detail pages tell each entity's story (real image, record,
-- launches per year, what flew from where, related entities), so each gets a
-- single function returning everything it needs. Launch sites get a list and
-- a profile (they had no pages before). All read-only, anon-executable.

CREATE OR REPLACE FUNCTION public.api_rocket_profile(p1 text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions AS $fn$
  WITH r AS (SELECT * FROM rocket_vehicles WHERE slug = p1 OR id::text = p1 LIMIT 1),
  l AS (SELECT le.* FROM launch_events le JOIN r ON le.rocket_id = r.id),
  flown AS (SELECT * FROM l WHERE outcome <> 'upcoming' AND launch_time <= NOW())
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM r) THEN NULL ELSE json_build_object(
    'rocket', (SELECT row_to_json(x) FROM (SELECT id, slug, name, variant, status, height_m, diameter_m, mass_kg, stages, payload_leo_kg, payload_gto_kg, payload_sso_kg, payload_tli_kg,
                                                  propellant_1, propellant_2, thrust_kn, isp_vacuum, reusable, reuse_type, first_flight, last_flight, description, image_url FROM r) x),
    'family', (SELECT row_to_json(x) FROM (SELECT rf.name, rf.country_code, rf.first_flight, rf.description FROM rocket_families rf JOIN r ON rf.id = r.family_id) x),
    'maker', (SELECT row_to_json(x) FROM (SELECT ag.name, ag.slug, ag.logo_url, ag.country_code, ag.agency_type FROM rocket_families rf JOIN r ON rf.id = r.family_id JOIN agencies ag ON ag.id = rf.manufacturer_id) x),
    'stats', json_build_object(
      'flown', (SELECT count(*) FROM flown),
      'successes', (SELECT count(*) FROM flown WHERE outcome = 'success'),
      'failures', (SELECT count(*) FROM flown WHERE outcome IN ('failure', 'partial_failure')),
      'upcoming', (SELECT count(*) FROM l WHERE outcome = 'upcoming' AND launch_time > NOW()),
      'first', (SELECT min(launch_time) FROM flown),
      'last', (SELECT max(launch_time) FROM flown)),
    'years', (SELECT json_object_agg(y, n) FROM (SELECT launch_year AS y, count(*) AS n FROM flown GROUP BY 1) t),
    'recent', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.launch_time DESC) FROM (
        SELECT f.id, f.name, f.mission_name, f.launch_time, f.outcome, f.mission_patch_url, f.image_url FROM flown f ORDER BY f.launch_time DESC LIMIT 12) x), '[]'::json),
    'upcoming', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.launch_time) FROM (
        SELECT u.id, u.name, u.mission_name, u.launch_time, u.mission_patch_url FROM l u WHERE u.outcome = 'upcoming' AND u.launch_time > NOW() ORDER BY u.launch_time LIMIT 6) x), '[]'::json),
    'engines', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.stage NULLS LAST) FROM (
        SELECT re.stage, re.engine_count, e.name, e.manufacturer, e.cycle, e.propellant, e.thrust_sl_kn, e.thrust_vac_kn, e.isp_sl_s, e.isp_vac_s
          FROM rocket_engines re JOIN engines e ON e.id = re.engine_id JOIN r ON re.rocket_id = r.id) x), '[]'::json),
    'sites', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.n DESC) FROM (
        SELECT ls.id, ls.name, count(*) AS n FROM flown f JOIN launch_sites ls ON ls.id = f.launch_site_id GROUP BY ls.id, ls.name ORDER BY count(*) DESC LIMIT 6) x), '[]'::json),
    'siblings', COALESCE((SELECT json_agg(row_to_json(x)) FROM (
        SELECT rv.slug, rv.name, rv.image_url, rv.total_launches FROM rocket_vehicles rv JOIN r ON rv.family_id = r.family_id AND rv.id <> r.id
         ORDER BY rv.total_launches DESC NULLS LAST LIMIT 8) x), '[]'::json),
    'landings', (SELECT json_build_object('attempts', count(*) FILTER (WHERE b.landing_attempt), 'successes', count(*) FILTER (WHERE b.landing_success))
                   FROM launch_boosters b JOIN flown f ON f.id = b.launch_id)
  ) END
$fn$;

CREATE OR REPLACE FUNCTION public.api_agency_profile(p1 text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions AS $fn$
  WITH a AS (SELECT * FROM agencies WHERE slug = p1 OR id::text = p1 LIMIT 1),
  l AS (SELECT le.* FROM launch_events le JOIN a ON le.agency_id = a.id),
  flown AS (SELECT * FROM l WHERE outcome <> 'upcoming' AND launch_time <= NOW())
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM a) THEN NULL ELSE json_build_object(
    'agency', (SELECT row_to_json(x) FROM (SELECT id, slug, name, abbrev, country_code, agency_type, founding_year, description, logo_url, website FROM a) x),
    'stats', json_build_object(
      'flown', (SELECT count(*) FROM flown),
      'successes', (SELECT count(*) FROM flown WHERE outcome = 'success'),
      'failures', (SELECT count(*) FROM flown WHERE outcome IN ('failure', 'partial_failure')),
      'upcoming', (SELECT count(*) FROM l WHERE outcome = 'upcoming' AND launch_time > NOW()),
      'first', (SELECT min(launch_time) FROM flown),
      'last', (SELECT max(launch_time) FROM flown),
      'last12m', (SELECT count(*) FROM flown WHERE launch_time > NOW() - INTERVAL '365 days')),
    'years', (SELECT json_object_agg(y, n) FROM (SELECT launch_year AS y, count(*) AS n FROM flown GROUP BY 1) t),
    'hero', (SELECT row_to_json(x) FROM (SELECT f.id, f.name, f.launch_time, f.image_url FROM flown f WHERE f.image_url IS NOT NULL ORDER BY f.launch_time DESC LIMIT 1) x),
    'rockets', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.n DESC) FROM (
        SELECT rv.slug, rv.name, rv.image_url, count(*) AS n, max(f.launch_time) AS last FROM flown f JOIN rocket_vehicles rv ON rv.id = f.rocket_id
         GROUP BY rv.id ORDER BY count(*) DESC LIMIT 12) x), '[]'::json),
    'built', COALESCE((SELECT json_agg(row_to_json(x)) FROM (
        SELECT rv.slug, rv.name, rv.image_url, rv.total_launches FROM rocket_vehicles rv JOIN rocket_families rf ON rf.id = rv.family_id JOIN a ON rf.manufacturer_id = a.id
         ORDER BY rv.total_launches DESC NULLS LAST LIMIT 12) x), '[]'::json),
    'sites', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.n DESC) FROM (
        SELECT ls.id, ls.name, ls.country_code, count(*) AS n FROM flown f JOIN launch_sites ls ON ls.id = f.launch_site_id GROUP BY ls.id ORDER BY count(*) DESC LIMIT 8) x), '[]'::json),
    'recent', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.launch_time DESC) FROM (
        SELECT f.id, f.name, f.mission_name, f.launch_time, f.outcome, f.mission_patch_url, f.image_url FROM flown f ORDER BY f.launch_time DESC LIMIT 10) x), '[]'::json),
    'upcoming', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.launch_time) FROM (
        SELECT u.id, u.name, u.mission_name, u.launch_time, u.mission_patch_url FROM l u WHERE u.outcome = 'upcoming' AND u.launch_time > NOW() ORDER BY u.launch_time LIMIT 6) x), '[]'::json),
    'satellites', COALESCE((SELECT json_agg(row_to_json(x)) FROM (
        SELECT s.slug, s.name, s.purpose, s.image_url, s.launch_date FROM satellites s WHERE s.operator_name = (SELECT name FROM a) AND s.slug IS NOT NULL
         ORDER BY s.launch_date DESC NULLS LAST LIMIT 12) x), '[]'::json),
    'satellite_count', (SELECT count(*) FROM satellites s WHERE s.operator_name = (SELECT name FROM a))
  ) END
$fn$;

CREATE OR REPLACE FUNCTION public.api_launch_sites() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions AS $fn$
  SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.flown DESC, x.name), '[]'::json) FROM (
    SELECT ls.id, ls.name, ls.code, ls.country_code, ls.active,
           st_y(ls.location::geometry) AS lat, st_x(ls.location::geometry) AS lng,
           count(le.id) FILTER (WHERE le.outcome <> 'upcoming' AND le.launch_time <= NOW()) AS flown,
           count(le.id) FILTER (WHERE le.outcome = 'upcoming' AND le.launch_time > NOW()) AS upcoming,
           min(le.launch_year) FILTER (WHERE le.outcome <> 'upcoming') AS first_year,
           max(le.launch_time) FILTER (WHERE le.outcome <> 'upcoming' AND le.launch_time <= NOW()) AS last_launch,
           ag.name AS operator_name, ag.slug AS operator_slug
      FROM launch_sites ls
      LEFT JOIN launch_events le ON le.launch_site_id = ls.id
      LEFT JOIN agencies ag ON ag.id = ls.operator_id
     GROUP BY ls.id, ag.name, ag.slug) x
$fn$;

CREATE OR REPLACE FUNCTION public.api_launch_site_profile(p1 text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions AS $fn$
  WITH s AS (SELECT * FROM launch_sites WHERE id::text = p1 LIMIT 1),
  l AS (SELECT le.* FROM launch_events le JOIN s ON le.launch_site_id = s.id),
  flown AS (SELECT * FROM l WHERE outcome <> 'upcoming' AND launch_time <= NOW())
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM s) THEN NULL ELSE json_build_object(
    'site', (SELECT row_to_json(x) FROM (SELECT s.id, s.name, s.code, s.country_code, s.active, s.altitude_m, s.description,
                                                st_y(s.location::geometry) AS lat, st_x(s.location::geometry) AS lng FROM s) x),
    'operator', (SELECT row_to_json(x) FROM (SELECT ag.name, ag.slug, ag.logo_url FROM agencies ag JOIN s ON ag.id = s.operator_id) x),
    'stats', json_build_object(
      'flown', (SELECT count(*) FROM flown),
      'successes', (SELECT count(*) FROM flown WHERE outcome = 'success'),
      'failures', (SELECT count(*) FROM flown WHERE outcome IN ('failure', 'partial_failure')),
      'upcoming', (SELECT count(*) FROM l WHERE outcome = 'upcoming' AND launch_time > NOW()),
      'first', (SELECT min(launch_time) FROM flown),
      'last', (SELECT max(launch_time) FROM flown)),
    'first_launch', (SELECT row_to_json(x) FROM (SELECT f.id, f.name, f.launch_time FROM flown f ORDER BY f.launch_time LIMIT 1) x),
    'years', (SELECT json_object_agg(y, n) FROM (SELECT launch_year AS y, count(*) AS n FROM flown GROUP BY 1) t),
    'hero', (SELECT row_to_json(x) FROM (SELECT f.id, f.name, f.launch_time, f.image_url FROM flown f WHERE f.image_url IS NOT NULL ORDER BY f.launch_time DESC LIMIT 1) x),
    'rockets', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.n DESC) FROM (
        SELECT rv.slug, rv.name, rv.image_url, count(*) AS n FROM flown f JOIN rocket_vehicles rv ON rv.id = f.rocket_id GROUP BY rv.id ORDER BY count(*) DESC LIMIT 12) x), '[]'::json),
    'agencies', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.n DESC) FROM (
        SELECT ag.slug, ag.name, ag.logo_url, count(*) AS n FROM flown f JOIN agencies ag ON ag.id = f.agency_id GROUP BY ag.id ORDER BY count(*) DESC LIMIT 8) x), '[]'::json),
    'recent', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.launch_time DESC) FROM (
        SELECT f.id, f.name, f.mission_name, f.launch_time, f.outcome, f.mission_patch_url, f.image_url FROM flown f ORDER BY f.launch_time DESC LIMIT 12) x), '[]'::json),
    'upcoming', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.launch_time) FROM (
        SELECT u.id, u.name, u.mission_name, u.launch_time, u.mission_patch_url FROM l u WHERE u.outcome = 'upcoming' AND u.launch_time > NOW() ORDER BY u.launch_time LIMIT 6) x), '[]'::json)
  ) END
$fn$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.api_rocket_profile(text), public.api_agency_profile(text), public.api_launch_sites(), public.api_launch_site_profile(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.api_rocket_profile(text), public.api_agency_profile(text), public.api_launch_sites(), public.api_launch_site_profile(text) TO anon;
END $$;

NOTIFY pgrst, 'reload schema';
