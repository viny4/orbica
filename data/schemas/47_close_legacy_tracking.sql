-- Close the legacy anon tracking path.
--
-- Since tracking v3 (44_tracking_v3.sql) the site posts events to its own
-- /api/t edge route, which adds Cloudflare network facts and gets every hit
-- bot-scored by api_track_event_v3. The browser used to fall back to the old
-- anon RPC api_track_event when /api/t failed — and that fallback skipped all
-- bot scoring. In Nov 2026 nearly all such fallback hits were scrapers (one
-- deep page, 0 s, no network/language, odd screen sizes, every 1-3 min from
-- US/HK/SG/CN), which the admin dashboard counted as real visitors.
--
-- 1. anon/authenticated can no longer call api_track_event. The web tracker no
--    longer falls back to it either. The function is kept for rollback.
-- 2. Events that arrived through the legacy path AFTER v3 went live are marked
--    as bots, with reason 'legacy_ingest' so this is reversible.
--
-- Rollback:
--   GRANT EXECUTE ON FUNCTION public.api_track_event(jsonb) TO anon;
--   UPDATE analytics_events
--      SET is_bot = false, bot_reasons = array_remove(bot_reasons, 'legacy_ingest')
--    WHERE 'legacy_ingest' = ANY(bot_reasons);
--   (bot_score is left raised; recompute from bot_reasons if needed.)

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE EXECUTE ON FUNCTION public.api_track_event(jsonb) FROM anon, authenticated;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.api_track_event(jsonb) FROM PUBLIC;

UPDATE analytics_events
   SET is_bot = true,
       bot_score = greatest(coalesce(bot_score, 0), 50),
       bot_reasons = array_append(coalesce(bot_reasons, '{}'), 'legacy_ingest')
 WHERE coalesce(tracker_version, '') <> 'v3'
   AND NOT coalesce(is_bot, false)
   AND "timestamp" >= (SELECT min("timestamp") FROM analytics_events WHERE tracker_version = 'v3');
