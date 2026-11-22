-- Admin: show the location a visitor chose to share.
--
-- IP location is wrong for VPN / company-network users (Tailscale exits via
-- Microsoft in Pune for someone in Cheyyur). When a visitor allows browser
-- location (Your Sky, tracker, passes, home), the site now sends one
-- `location_shared` event per session: lat/lng rounded to 2 decimals (~1 km)
-- plus the town name from OpenStreetMap. The site says so next to each button.
-- admin_visitor() returns `shared_location`; admin_visitors() `shared_place`.
-- Rollback: re-apply admin_visitor from 51 and admin_visitors from 52.

CREATE OR REPLACE FUNCTION public.admin_visitor(p_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = public
AS $$
WITH ev AS (
  -- every event, bots included: the page says when and why they were flagged
  SELECT * FROM analytics_events WHERE anonymous_user_id = p_id
),
latest AS (
  SELECT * FROM ev ORDER BY timestamp DESC LIMIT 1
),
sess AS (
  SELECT session_id, min(timestamp) AS started, max(timestamp) AS ended
    FROM ev GROUP BY 1 ORDER BY 2 DESC LIMIT 30
),
first_ref AS (
  SELECT referrer, path FROM ev WHERE event_type = 'page_view' ORDER BY timestamp LIMIT 1
),
hashes AS (
  SELECT DISTINCT ip_hash FROM ev WHERE ip_hash IS NOT NULL
),
related AS (
  -- other (human) visitors seen from any of this visitor's hashed IPs
  SELECT o.anonymous_user_id AS id, max(o.timestamp) AS last_seen,
         count(*) FILTER (WHERE o.event_type = 'page_view') AS page_views,
         (array_agg(o.country ORDER BY o.timestamp DESC))[1] AS country,
         (array_agg(o.city ORDER BY o.timestamp DESC))[1] AS city,
         (array_agg(o.device ORDER BY o.timestamp DESC))[1] AS device,
         (array_agg(regexp_replace(coalesce(o.browser, ''), '\s+[0-9][0-9.]*$', '') ORDER BY o.timestamp DESC))[1] AS browser
    FROM analytics_events o
   WHERE o.ip_hash IN (SELECT ip_hash FROM hashes)
     AND o.anonymous_user_id <> p_id
     AND NOT coalesce(o.is_bot, false) AND (coalesce(o.browser, '') <> '' OR coalesce(o.os, '') <> '')
   GROUP BY 1 ORDER BY 2 DESC LIMIT 20
)
SELECT jsonb_build_object(
  'id', p_id,
  'first_seen', (SELECT min(timestamp) FROM ev),
  'last_seen', (SELECT max(timestamp) FROM ev),
  -- latest area the visitor shared via browser location (consented, ~1 km)
  'shared_location', (SELECT payload || jsonb_build_object('at', timestamp) FROM ev
                       WHERE event_type = 'location_shared' AND payload ? 'lat'
                       ORDER BY timestamp DESC LIMIT 1),
  'flagged', (SELECT coalesce(bool_or(coalesce(is_bot, false) OR (coalesce(browser, '') = '' AND coalesce(os, '') = '')), false) FROM ev),
  'flagged_events', (SELECT count(*) FILTER (WHERE coalesce(is_bot, false)) FROM ev),
  'total_events', (SELECT count(*) FROM ev),
  'total_sessions', (SELECT count(DISTINCT session_id) FROM ev),
  'total_page_views', (SELECT count(*) FROM ev WHERE event_type = 'page_view'),
  'profile', (SELECT jsonb_build_object(
      'country', l.country, 'region', l.region, 'city', l.city, 'timezone', l.cf_timezone,
      'language', l.accept_language, 'network', l.as_org, 'asn', l.asn,
      'datacenter', coalesce(l.is_datacenter, false),
      'device', l.device, 'os', l.os,
      'browser', regexp_replace(coalesce(l.browser, ''), '\s+[0-9][0-9.]*$', ''),
      'screen', l.screen_resolution,
      'bot_score', (SELECT max(coalesce(bot_score, 0)) FROM ev),
      'bot_reasons', (SELECT coalesce(jsonb_agg(DISTINCT r), '[]'::jsonb) FROM ev, unnest(coalesce(bot_reasons, '{}')) r),
      'first_referrer', (SELECT referrer FROM first_ref),
      'landing', (SELECT path FROM first_ref)
    ) FROM latest l),
  'related', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'last_seen', last_seen, 'page_views', page_views,
      'country', coalesce(country, ''), 'city', coalesce(city, ''),
      'device', coalesce(device, ''), 'browser', coalesce(browser, '')
    ) ORDER BY last_seen DESC) FROM related), '[]'::jsonb),
  'sessions', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', s.session_id, 'started', s.started, 'ended', s.ended,
      'duration', round(extract(epoch FROM s.ended - s.started)),
      'events', (SELECT jsonb_agg(jsonb_build_object(
          'ts', e.timestamp, 'type', e.event_type, 'path', e.path,
          'is_bot', coalesce(e.is_bot, false), 'bot_score', e.bot_score, 'bot_reasons', e.bot_reasons,
          'referrer', e.referrer, 'query', e.payload->>'query',
          'visible_ms', (e.payload->>'visible_ms')::numeric,
          'scrolls', (e.payload->>'scrolls')::int,
          'clicks', (e.payload->>'clicks')::int,
          'keys', (e.payload->>'keys')::int,
          'country', e.country, 'city', e.city, 'device', e.device, 'os', e.os,
          'browser', regexp_replace(coalesce(e.browser, ''), '\s+[0-9][0-9.]*$', '')
        ) ORDER BY e.timestamp)
        FROM ev e WHERE e.session_id = s.session_id)
    ) ORDER BY s.started DESC) FROM sess s), '[]'::jsonb)
);
$$;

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
         concat_ws(', ', payload->>'place', payload->>'state') AS place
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
