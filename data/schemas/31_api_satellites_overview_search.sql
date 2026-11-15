-- ORBICA — the satellites landing overview, and search with images.
--
-- api_satellites_overview: what's up there at a glance (payloads vs rocket
-- bodies vs debris, orbits, the biggest constellations, notable spacecraft
-- with photos, the newest arrivals).
-- api_search_v2: one search across rockets, satellites (name or NORAD id),
-- agencies, launches and launch sites, each with a thumbnail and a one-line
-- description, so results can be shown visually.

CREATE OR REPLACE FUNCTION public.api_satellites_overview() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT json_build_object(
    'tracked', (SELECT count(DISTINCT satellite_id) FROM tle_snapshots WHERE captured_at > NOW() - INTERVAL '3 days'),
    'by_type', (SELECT json_object_agg(COALESCE(object_type, 'UNK'), n) FROM (SELECT object_type, count(*) AS n FROM satellites WHERE reentry_date IS NULL GROUP BY 1) t),
    'by_orbit', COALESCE((SELECT json_agg(row_to_json(t) ORDER BY t.n DESC) FROM (
        SELECT orbit_type, count(*) AS n FROM satellites WHERE reentry_date IS NULL AND orbit_type IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 6) t), '[]'::json),
    'constellations', COALESCE((SELECT json_agg(row_to_json(t) ORDER BY t.n DESC) FROM (
        SELECT constellation AS name, count(*) AS n FROM satellites WHERE constellation IS NOT NULL AND reentry_date IS NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 8) t), '[]'::json),
    'featured', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT slug, name, image_url, purpose, norad_id FROM satellites
         WHERE image_url IS NOT NULL AND slug IS NOT NULL AND reentry_date IS NULL AND object_type = 'PAY'
         ORDER BY rcs_m2 DESC NULLS LAST LIMIT 8) t), '[]'::json),
    'newest', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT slug, name, purpose, launch_date, image_url FROM satellites
         WHERE slug IS NOT NULL AND launch_date IS NOT NULL AND launch_date <= CURRENT_DATE AND object_type = 'PAY'
         ORDER BY launch_date DESC, norad_id DESC LIMIT 8) t), '[]'::json)
  )
$fn$;

CREATE OR REPLACE FUNCTION public.api_search_v2(p1 text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  WITH q AS (SELECT trim(p1) AS t, '%' || replace(replace(trim(p1), '%', ''), '_', '') || '%' AS pat)
  SELECT COALESCE(json_agg(row_to_json(r)), '[]'::json) FROM (
    (SELECT 'rocket'::text AS kind, rv.slug::text AS key, rv.name::text AS name, rv.image_url::text AS image,
            concat(COALESCE(rv.total_launches, 0), ' flights', CASE WHEN rv.status = 'active' THEN ' · flying' ELSE '' END) AS sub
       FROM rocket_vehicles rv, q WHERE length(q.t) >= 2 AND rv.slug IS NOT NULL AND rv.name ILIKE q.pat
      ORDER BY rv.total_launches DESC NULLS LAST LIMIT 6)
    UNION ALL
    (SELECT 'satellite', s.slug::text, s.name::text, s.image_url::text, concat_ws(' · ', s.purpose, 'NORAD ' || s.norad_id)
       FROM satellites s, q WHERE length(q.t) >= 2 AND s.slug IS NOT NULL
        AND (s.name ILIKE q.pat OR s.norad_id::text = q.t OR s.wikipedia_url ILIKE replace(q.pat, ' ', '_'))
      ORDER BY (s.norad_id::text = q.t) DESC, (s.wikipedia_url ILIKE replace(q.pat, ' ', '_')) DESC, (s.image_url IS NOT NULL) DESC, (s.reentry_date IS NULL) DESC, s.launch_date DESC NULLS LAST LIMIT 8)
    UNION ALL
    (SELECT 'agency', a.slug::text, a.name::text, a.logo_url::text, concat_ws(' · ', a.abbrev, a.agency_type)
       FROM agencies a, q WHERE length(q.t) >= 2 AND a.slug IS NOT NULL AND (a.name ILIKE q.pat OR a.abbrev ILIKE q.t)
      ORDER BY a.total_launches DESC NULLS LAST LIMIT 5)
    UNION ALL
    (SELECT 'launch', le.id::text, le.name::text, COALESCE(le.mission_patch_url, le.image_url)::text, to_char(le.launch_time, 'YYYY-MM-DD') || ' · ' || le.outcome
       FROM launch_events le, q WHERE length(q.t) >= 2 AND (le.name ILIKE q.pat OR le.mission_name ILIKE q.pat)
      ORDER BY le.launch_time DESC LIMIT 6)
    UNION ALL
    (SELECT 'site', ls.id::text, ls.name::text, NULL::text, ls.country_code::text
       FROM launch_sites ls, q WHERE length(q.t) >= 2 AND ls.name ILIKE q.pat
      ORDER BY ls.name LIMIT 4)
  ) r
$fn$;

REVOKE ALL ON FUNCTION public.api_satellites_overview(), public.api_search_v2(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_satellites_overview(), public.api_search_v2(text) TO anon;
NOTIFY pgrst, 'reload schema';
