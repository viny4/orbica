-- ORBICA — data freshness for the site's provenance bar (and the homepage).
--
-- The web app has called /sync-status since it was written, but the RPC never
-- existed in production (PostgREST 404), so it always fell back to a slower
-- path. This adds it, plus what the v2 provenance bar shows: how many objects
-- have current orbits and when the newest TLE was fetched.

CREATE OR REPLACE FUNCTION public.api_sync_status() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT json_build_object(
    'last_run_at',     (SELECT max(timestamp) FROM sync_logs WHERE job_name = 'refresh-run'),
    'last_run_status', (SELECT status FROM sync_logs WHERE job_name = 'refresh-run'
                         ORDER BY timestamp DESC LIMIT 1),
    'last_success_at', (SELECT max(timestamp) FROM sync_logs
                         WHERE job_name = 'refresh-run' AND status = 'success'),
    'tle_fetched_at',  (SELECT max(captured_at) FROM tle_snapshots),
    'tracked_objects', (SELECT count(DISTINCT satellite_id) FROM tle_snapshots
                         WHERE captured_at > NOW() - INTERVAL '2 days'),
    'catalogue_size',  (SELECT count(*) FROM satellites)
  )
$fn$;

REVOKE ALL ON FUNCTION public.api_sync_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_sync_status() TO anon;

NOTIFY pgrst, 'reload schema';
