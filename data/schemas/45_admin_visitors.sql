-- Admin: per-visitor views for the admin dashboard (orbica-admin-web).
--
-- admin_analytics() only returns totals. These two functions return the people
-- behind them: one row per anonymous visitor (the random id the tracker keeps in
-- the browser — no names, emails or IPs exist), and the full journey of one
-- visitor: every session, when it started and ended, and each page with the time
-- spent on it (from the v3 page_exit beacon's visible_ms).
--
-- Bots are excluded the same way admin_analytics() does it.
-- service_role only: the dashboard calls them server-side.
-- Rollback: DROP FUNCTION IF EXISTS public.admin_visitors(int, int);
--           DROP FUNCTION IF EXISTS public.admin_visitor(uuid);

-- One row per visitor active in the window, most recently seen first.
CREATE OR REPLACE FUNCTION public.admin_visitors(p_days int DEFAULT 30, p_limit int DEFAULT 200)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = public
AS $$
WITH bounds AS (
  SELECT CASE WHEN coalesce(p_days, 0) > 0 THEN now() - make_interval(days => p_days) END AS since
),
human AS (
  SELECT * FROM analytics_events
   WHERE NOT coalesce(is_bot, false) AND (coalesce(browser, '') <> '' OR coalesce(os, '') <> '')
),
ev AS (
  SELECT e.* FROM human e, bounds b WHERE b.since IS NULL OR e.timestamp >= b.since
),
latest AS (
  -- newest event per visitor: where they are / were last, on what device
  SELECT DISTINCT ON (anonymous_user_id)
         anonymous_user_id AS id, timestamp AS last_seen, event_type AS last_event,
         country, city, device, os,
         regexp_replace(coalesce(browser, ''), '\s+[0-9][0-9.]*$', '') AS browser
    FROM ev ORDER BY anonymous_user_id, timestamp DESC
),
last_page AS (
  SELECT DISTINCT ON (anonymous_user_id) anonymous_user_id AS id, path
    FROM ev WHERE event_type = 'page_view' AND path IS NOT NULL
   ORDER BY anonymous_user_id, timestamp DESC
),
first_ref AS (
  -- how they first arrived in this window: external referrer host or Direct
  SELECT DISTINCT ON (anonymous_user_id) anonymous_user_id AS id,
         CASE WHEN coalesce(referrer, '') ~* '^https?://((www\.)?orbica\.space|localhost|127\.0\.0\.1)' THEN 'Direct'
              ELSE coalesce(nullif(substring(referrer FROM '^https?://(?:www\.)?([^/:?#]+)'), ''), 'Direct') END AS source,
         path AS landing
    FROM ev WHERE event_type = 'page_view'
   ORDER BY anonymous_user_id, timestamp
),
sess AS (
  SELECT anonymous_user_id AS id, session_id,
         extract(epoch FROM max(timestamp) - min(timestamp)) AS dur
    FROM ev GROUP BY 1, 2
),
agg AS (
  SELECT anonymous_user_id AS id, min(timestamp) AS first_seen,
         count(DISTINCT session_id) AS sessions,
         count(*) FILTER (WHERE event_type = 'page_view') AS page_views,
         count(*) FILTER (WHERE event_type = 'search') AS searches
    FROM ev GROUP BY 1
),
ever AS (
  -- first time ever seen, to tell new visitors from returning ones
  SELECT anonymous_user_id AS id, min(timestamp) AS first_ever
    FROM human WHERE anonymous_user_id IN (SELECT id FROM agg) GROUP BY 1
),
rows AS (
  SELECT a.id, a.first_seen, l.last_seen, a.sessions, a.page_views, a.searches,
         (SELECT coalesce(round(sum(dur)), 0) FROM sess s WHERE s.id = a.id) AS time_spent,
         e.first_ever, l.country, l.city, l.device, l.os, l.browser,
         lp.path AS last_path, fr.source, fr.landing,
         -- online = any event in the last 5 minutes and the last thing wasn't leaving
         (l.last_seen >= now() - interval '5 minutes' AND l.last_event <> 'page_exit') AS online
    FROM agg a
    JOIN latest l ON l.id = a.id
    LEFT JOIN ever e ON e.id = a.id
    LEFT JOIN last_page lp ON lp.id = a.id
    LEFT JOIN first_ref fr ON fr.id = a.id
   ORDER BY l.last_seen DESC
   LIMIT greatest(1, least(coalesce(p_limit, 200), 1000))
)
SELECT jsonb_build_object(
  'generated_at', now(),
  'total', (SELECT count(*) FROM agg),
  'visitors', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'first_seen', first_seen, 'last_seen', last_seen, 'first_ever', first_ever,
      'sessions', sessions, 'page_views', page_views, 'searches', searches, 'time_spent', time_spent,
      'country', coalesce(country, ''), 'city', coalesce(city, ''), 'device', coalesce(device, ''),
      'os', coalesce(os, ''), 'browser', coalesce(browser, ''),
      'last_path', last_path, 'source', coalesce(source, 'Direct'), 'landing', landing, 'online', online
    ) ORDER BY last_seen DESC) FROM rows), '[]'::jsonb)
);
$$;

-- One visitor's full journey: newest 30 sessions, each with its events in order.
CREATE OR REPLACE FUNCTION public.admin_visitor(p_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = public
AS $$
WITH ev AS (
  SELECT * FROM analytics_events
   WHERE anonymous_user_id = p_id
     AND NOT coalesce(is_bot, false) AND (coalesce(browser, '') <> '' OR coalesce(os, '') <> '')
),
sess AS (
  SELECT session_id, min(timestamp) AS started, max(timestamp) AS ended
    FROM ev GROUP BY 1 ORDER BY 2 DESC LIMIT 30
)
SELECT jsonb_build_object(
  'id', p_id,
  'first_seen', (SELECT min(timestamp) FROM ev),
  'last_seen', (SELECT max(timestamp) FROM ev),
  'sessions', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', s.session_id, 'started', s.started, 'ended', s.ended,
      'duration', round(extract(epoch FROM s.ended - s.started)),
      'events', (SELECT jsonb_agg(jsonb_build_object(
          'ts', e.timestamp, 'type', e.event_type, 'path', e.path,
          'referrer', e.referrer, 'query', e.payload->>'query',
          'visible_ms', (e.payload->>'visible_ms')::numeric,
          'country', e.country, 'city', e.city, 'device', e.device, 'os', e.os,
          'browser', regexp_replace(coalesce(e.browser, ''), '\s+[0-9][0-9.]*$', '')
        ) ORDER BY e.timestamp)
        FROM ev e WHERE e.session_id = s.session_id)
    ) ORDER BY s.started DESC) FROM sess s), '[]'::jsonb)
);
$$;

REVOKE ALL ON FUNCTION public.admin_visitors(int, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_visitor(uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.admin_visitors(int, int) FROM anon, authenticated;
    REVOKE ALL ON FUNCTION public.admin_visitor(uuid) FROM anon, authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.admin_visitors(int, int) TO service_role;
    GRANT EXECUTE ON FUNCTION public.admin_visitor(uuid) TO service_role;
  END IF;
END $$;
