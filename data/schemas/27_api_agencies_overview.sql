-- ORBICA — the agencies page in one call.
--
-- The page tells who launches to space, then and now: each provider with its
-- launches per year since 1957 (for a sparkline), success record, first and
-- last year, and the last 12 months; plus the organisations in the directory
-- that have never launched (operators, manufacturers), listed separately.

CREATE OR REPLACE FUNCTION public.api_agencies_overview() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  WITH flown AS (
    SELECT agency_id, launch_year, launch_time, outcome
      FROM launch_events
     WHERE outcome <> 'upcoming' AND agency_id IS NOT NULL AND launch_time <= NOW()
  ), per_year AS (
    SELECT agency_id, launch_year, count(*) AS n FROM flown GROUP BY 1, 2
  ), stats AS (
    SELECT agency_id,
           count(*) AS flown,
           count(*) FILTER (WHERE outcome = 'success') AS successes,
           count(*) FILTER (WHERE outcome IN ('failure', 'partial_failure')) AS failures,
           min(launch_year) AS first_year,
           max(launch_year) AS last_year,
           count(*) FILTER (WHERE launch_time > NOW() - INTERVAL '365 days') AS last_12m
      FROM flown GROUP BY 1
  ), upcoming AS (
    SELECT agency_id, count(*) AS n FROM launch_events
     WHERE outcome = 'upcoming' AND launch_time > NOW() AND agency_id IS NOT NULL GROUP BY 1
  )
  SELECT json_build_object(
    'providers', COALESCE((SELECT json_agg(row_to_json(p) ORDER BY p.flown DESC) FROM (
        SELECT a.id, a.slug, a.name, a.abbrev, a.country_code, a.agency_type, a.logo_url, a.founding_year,
               s.flown, s.successes, s.failures, s.first_year, s.last_year, s.last_12m,
               COALESCE(u.n, 0) AS upcoming,
               (SELECT json_object_agg(py.launch_year, py.n) FROM per_year py WHERE py.agency_id = a.id) AS years
          FROM stats s
          JOIN agencies a ON a.id = s.agency_id
          LEFT JOIN upcoming u ON u.agency_id = a.id) p), '[]'::json),
    'others', COALESCE((SELECT json_agg(row_to_json(o) ORDER BY o.name) FROM (
        SELECT a.id, a.slug, a.name, a.abbrev, a.country_code, a.agency_type, a.logo_url
          FROM agencies a
         WHERE NOT EXISTS (SELECT 1 FROM stats s WHERE s.agency_id = a.id)) o), '[]'::json)
  )
$fn$;

REVOKE ALL ON FUNCTION public.api_agencies_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_agencies_overview() TO anon;

NOTIFY pgrst, 'reload schema';
