-- Sync history for the /sync-logs admin page, read straight from Supabase.
--
-- The page used the Go API's GET /api/v1/sync-logs, which went dark when the
-- Render service was suspended, so it always showed "No Runs". This is the
-- same query. Only service_role may call it: the site's /api/admin/sync-logs
-- edge route checks the admin session cookie, then calls this server-side.
--
-- Rollback: DROP FUNCTION IF EXISTS public.admin_sync_logs(int, int, text, text);

CREATE OR REPLACE FUNCTION public.admin_sync_logs(
  p_limit int DEFAULT 20, p_offset int DEFAULT 0, p_query text DEFAULT '', p_status text DEFAULT 'all'
) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH filtered AS (
    SELECT id, "timestamp", job_name, status, records_added, records_updated, details
      FROM sync_logs
     WHERE (coalesce(p_query, '') = '' OR job_name ILIKE '%' || p_query || '%' OR details::text ILIKE '%' || p_query || '%')
       AND (coalesce(p_status, 'all') = 'all' OR status = p_status)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtered),
    'data', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p."timestamp" DESC) FROM (
              SELECT * FROM filtered ORDER BY "timestamp" DESC
               LIMIT least(greatest(coalesce(p_limit, 20), 1), 200)
              OFFSET least(greatest(coalesce(p_offset, 0), 0), 1000000)) p), '[]'::jsonb)
  )
$$;

REVOKE ALL ON FUNCTION public.admin_sync_logs(int, int, text, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.admin_sync_logs(int, int, text, text) FROM anon, authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.admin_sync_logs(int, int, text, text) TO service_role;
  END IF;
END $$;
