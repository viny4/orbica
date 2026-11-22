-- admin_visitor(): read page_exit engagement from `signals`.
--
-- The v3 tracker sends time-on-page and interaction counts of a page_exit in
-- `signals` (stored in analytics_events.signals), not in `payload`, so the
-- journey's "time · scrolled · clicks" per page was always empty. Read signals
-- first, payload as a fallback.
-- Rollback: re-apply admin_visitor from 53_admin_shared_location.sql.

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
          'visible_ms', (coalesce(e.signals, e.payload)->>'visible_ms')::numeric,
          'scrolls', (coalesce(e.signals, e.payload)->>'scrolls')::int,
          'clicks', (coalesce(e.signals, e.payload)->>'clicks')::int,
          'keys', (coalesce(e.signals, e.payload)->>'keys')::int,
          'country', e.country, 'city', e.city, 'device', e.device, 'os', e.os,
          'browser', regexp_replace(coalesce(e.browser, ''), '\s+[0-9][0-9.]*$', '')
        ) ORDER BY e.timestamp)
        FROM ev e WHERE e.session_id = s.session_id)
    ) ORDER BY s.started DESC) FROM sess s), '[]'::jsonb)
);
$$;

REVOKE ALL ON FUNCTION public.admin_visitor(uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.admin_visitor(uuid) FROM anon, authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.admin_visitor(uuid) TO service_role;
  END IF;
END $$;
