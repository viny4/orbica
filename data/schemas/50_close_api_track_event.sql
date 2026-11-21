-- Close the anon tracking RPC for good (redo of 47's REVOKE, undone by 49).
--
-- /api/t now works in production (SUPABASE_SERVICE_ROLE_KEY added to the
-- Pages project on 2026-11-21; probe answered 204), so every browser event is
-- bot-scored by api_track_event_v3. The web tracker no longer falls back to
-- api_track_event, and anon may no longer call it.
-- Rollback: GRANT EXECUTE ON FUNCTION public.api_track_event(jsonb) TO anon;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE EXECUTE ON FUNCTION public.api_track_event(jsonb) FROM anon, authenticated;
  END IF;
END $$;
