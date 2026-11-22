-- Neighbourhood-level shared location.
--
-- Visitors who allow browser location now give ~100 m (3 decimals) and their
-- neighbourhood name (e.g. Egmore, Chetpet) from OpenStreetMap, instead of
-- ~1 km and the town. The list's shared place includes the neighbourhood.
-- admin_visitor() returns the payload as before (now with `neighbourhood`).
-- Rollback: re-apply admin_visitors from 53_admin_shared_location.sql.

CREATE OR REPLACE FUNCTION public.admin_visitors(p_days int DEFAULT 30, p_limit int DEFAULT 200)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = public
AS $$
WITH bounds AS (
  SELECT CASE WHEN coalesce(p_days, 0) > 0 THEN now() - make_interval(days => p_days) END AS since
),
ev AS (
  -- everyone, bots included; each visitor carries its bot verdict and reasons
  SELECT e.*, (coalesce(e.is_bot, false) OR (coalesce(e.browser, '') = '' AND coalesce(e.os, '') = '')) AS bot
    FROM analytics_events e, bounds b WHERE b.since IS NULL OR e.timestamp >= b.since
),
latest AS (
  SELECT DISTINCT ON (anonymous_user_id)
         anonymous_user_id AS id, timestamp AS last_seen, event_type AS last_event,
         country, region, city, device, os, as_org, accept_language, screen_resolution,
         regexp_replace(coalesce(browser, ''), '\s+[0-9][0-9.]*$', '') AS browser
    FROM ev ORDER BY anonymous_user_id, timestamp DESC
),
last_page AS (
  SELECT DISTINCT ON (anonymous_user_id) anonymous_user_id AS id, path
    FROM ev WHERE event_type = 'page_view' AND path IS NOT NULL
   ORDER BY anonymous_user_id, timestamp DESC
),
first_ref AS (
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
shared AS (
  SELECT DISTINCT ON (anonymous_user_id) anonymous_user_id AS id,
         concat_ws(', ', payload->>'neighbourhood', payload->>'place', payload->>'state') AS place
    FROM ev WHERE event_type = 'location_shared' AND payload ? 'lat'
   ORDER BY anonymous_user_id, timestamp DESC
),
sess_total AS (
  SELECT id, round(sum(dur)) AS time_spent FROM sess GROUP BY 1
),
agg AS (
  SELECT anonymous_user_id AS id, min(timestamp) AS first_seen,
         count(DISTINCT session_id) AS sessions,
         count(*) FILTER (WHERE event_type = 'page_view') AS page_views,
         count(*) FILTER (WHERE event_type = 'search') AS searches,
         max(coalesce(bot_score, 0)) AS bot_score,
         bool_or(coalesce(is_datacenter, false)) AS datacenter,
         bool_and(bot) AS is_bot
    FROM ev GROUP BY 1
),
reasons AS (
  SELECT e.anonymous_user_id AS id, array_agg(DISTINCT r) AS bot_reasons
    FROM ev e, unnest(e.bot_reasons) r GROUP BY 1
),
ever AS (
  SELECT anonymous_user_id AS id, min(timestamp) AS first_ever
    FROM analytics_events WHERE anonymous_user_id IN (SELECT id FROM agg) GROUP BY 1
),
rows AS (
  SELECT a.id, a.first_seen, l.last_seen, a.sessions, a.page_views, a.searches,
         coalesce(st.time_spent, 0) AS time_spent, sh.place AS shared_place,
         e.first_ever, l.country, l.region, l.city, l.device, l.os, l.browser,
         l.as_org, l.accept_language, l.screen_resolution,
         lp.path AS last_path, fr.source, fr.landing,
         a.bot_score, a.is_bot, coalesce(rs.bot_reasons, '{}') AS bot_reasons,
         (NOT a.is_bot AND (a.bot_score >= 20 OR a.datacenter)) AS suspicious,
         (l.last_seen >= now() - interval '5 minutes' AND l.last_event <> 'page_exit') AS online
    FROM agg a
    JOIN latest l ON l.id = a.id
    LEFT JOIN ever e ON e.id = a.id
    LEFT JOIN last_page lp ON lp.id = a.id
    LEFT JOIN first_ref fr ON fr.id = a.id
    LEFT JOIN reasons rs ON rs.id = a.id
    LEFT JOIN sess_total st ON st.id = a.id
    LEFT JOIN shared sh ON sh.id = a.id
   ORDER BY (l.last_seen >= now() - interval '5 minutes' AND l.last_event <> 'page_exit') DESC, l.last_seen DESC
   LIMIT greatest(1, least(coalesce(p_limit, 200), 2000))
)
SELECT jsonb_build_object(
  'generated_at', now(),
  'total', (SELECT count(*) FROM agg),
  'bots', (SELECT count(*) FROM agg WHERE is_bot),
  'visitors', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'first_seen', first_seen, 'last_seen', last_seen, 'first_ever', first_ever,
      'sessions', sessions, 'page_views', page_views, 'searches', searches, 'time_spent', time_spent,
      'country', coalesce(country, ''), 'region', coalesce(region, ''), 'city', coalesce(city, ''),
      'device', coalesce(device, ''), 'os', coalesce(os, ''), 'browser', coalesce(browser, ''),
      'network', coalesce(as_org, ''), 'language', coalesce(accept_language, ''),
      'screen', coalesce(screen_resolution, ''),
      'last_path', last_path, 'source', coalesce(source, 'Direct'), 'landing', landing,
      'bot_score', bot_score, 'is_bot', is_bot, 'bot_reasons', to_jsonb(bot_reasons),
      'suspicious', suspicious, 'online', online, 'shared_place', shared_place
    ) ORDER BY online DESC, last_seen DESC) FROM rows), '[]'::jsonb)
);
$$;

REVOKE ALL ON FUNCTION public.admin_visitors(int, int) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.admin_visitors(int, int) FROM anon, authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.admin_visitors(int, int) TO service_role;
  END IF;
END $$;
