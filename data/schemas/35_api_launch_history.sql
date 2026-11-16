-- Public read of a launch's schedule history and provenance, from the
-- activity_events the launch triggers record (34_activity_events.sql). Only
-- launch.* events, and only their public fields: no operator data leaves.
--   api_launch_history(id)      → {source, last_synced, changes: [...]}
--   api_recent_launch_moves(h)  → launches whose time moved in the last h hours
-- History starts on 2026-11-16, when change tracking was switched on.
-- Rollback: DROP FUNCTION api_launch_history(text), api_recent_launch_moves(int);

CREATE OR REPLACE FUNCTION public.api_launch_history(p1 text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT CASE WHEN l.id IS NULL THEN NULL ELSE json_build_object(
    'source', 'Launch Library 2',
    'source_url', CASE WHEN l.ll2_uuid IS NOT NULL THEN 'https://ll.thespacedevs.com/2.3.0/launches/' || l.ll2_uuid || '/' END,
    'last_synced', l.updated_at,
    'tracked_since', (SELECT min(created_at) FROM activity_events),
    'changes', COALESCE((SELECT json_agg(json_build_object(
        'kind', e.kind,
        'at', e.created_at,
        'previous_time', e.details->>'previous_time',
        'new_time', e.details->>'new_time',
        'moved_minutes', (e.details->>'moved_minutes')::numeric,
        'previous_status', e.details->>'previous_status',
        'new_status', e.details->>'new_status'
      ) ORDER BY e.created_at DESC)
      FROM activity_events e
      WHERE e.entity_type = 'launch' AND e.entity_id = l.id::text AND e.kind IN ('launch.new', 'launch.time_changed', 'launch.status_changed')), '[]'::json)
  ) END
  FROM (SELECT NULL) _ LEFT JOIN launch_events l ON l.id::text = p1
$fn$;

CREATE OR REPLACE FUNCTION public.api_recent_launch_moves(p1 int DEFAULT 72) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE(json_object_agg(entity_id, moved), '{}'::json) FROM (
    SELECT DISTINCT ON (entity_id) entity_id,
           json_build_object('previous_time', details->>'previous_time', 'moved_minutes', (details->>'moved_minutes')::numeric, 'at', created_at) AS moved
      FROM activity_events
     WHERE kind = 'launch.time_changed' AND created_at > now() - make_interval(hours => LEAST(GREATEST(p1, 1), 720))
     ORDER BY entity_id, created_at DESC
  ) x
$fn$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.api_launch_history(text), public.api_recent_launch_moves(int) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.api_launch_history(text), public.api_recent_launch_moves(int) TO anon;
END $$;

NOTIFY pgrst, 'reload schema';
