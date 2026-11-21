-- Re-open the anon tracking RPC (undo the REVOKE in 47_close_legacy_tracking.sql).
--
-- 47 assumed the site's /api/t route (tracking v3) was live. It is not: the
-- Cloudflare Pages project has no SUPABASE_SERVICE_ROLE_KEY, so /api/t answers
-- 503 and every browser — people and scrapers alike — tracks through this
-- anon RPC. Closing it stopped all tracking. Keep it open until /api/t works.
-- (47's UPDATE matched 0 rows, so no data needs restoring.)

GRANT EXECUTE ON FUNCTION public.api_track_event(jsonb) TO anon;
