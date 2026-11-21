-- Admin analytics in one call, read straight from Supabase.
--
-- The admin dashboard (viny4/orbica-admin-web) used to read the Go API's
-- /api/v1/admin/* endpoints, which went dark when the Render service was
-- suspended. This function runs the same aggregations over analytics_events
-- (filled by api_track_event) and returns every dashboard section at once.
--
-- Only the service_role key may call it: the dashboard calls it server-side
-- with SUPABASE_SERVICE_ROLE_KEY, never from a browser.
--
-- p_days: look-back window in days (1, 7, 30, 90…); NULL or 0 = all time.
--
-- Bots: besides is_bot, a hit whose user agent parsed to no browser AND no OS
-- is treated as a likely bot (headless scrapers: one hit per "visitor", deep
-- pages, ~160 countries). They are left out of every figure and reported as
-- overview.likely_bots so the filtering stays visible.
-- Rollback: DROP FUNCTION IF EXISTS public.admin_analytics(int);

CREATE OR REPLACE FUNCTION public.admin_analytics(p_days int DEFAULT 30)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = public
AS $$
WITH bounds AS (
  SELECT CASE WHEN coalesce(p_days, 0) > 0 THEN now() - make_interval(days => p_days) END AS since,
         CASE WHEN coalesce(p_days, 0) > 0 THEN now() - make_interval(days => 2 * p_days) END AS prev_since
),
human AS (
  SELECT * FROM analytics_events
   WHERE NOT coalesce(is_bot, false) AND (coalesce(browser, '') <> '' OR coalesce(os, '') <> '')
),
ev AS (
  SELECT e.* FROM human e, bounds b WHERE b.since IS NULL OR e.timestamp >= b.since
),
prev AS (
  SELECT e.* FROM human e, bounds b
   WHERE b.since IS NOT NULL AND e.timestamp >= b.prev_since AND e.timestamp < b.since
),
sess AS (
  SELECT session_id, extract(epoch FROM max(timestamp) - min(timestamp)) AS dur, count(*) AS n
    FROM ev GROUP BY session_id
)
SELECT jsonb_build_object(
  'generated_at', now(),
  'days', p_days,
  'overview', jsonb_build_object(
    'visitors',            (SELECT count(DISTINCT anonymous_user_id) FROM ev),
    'sessions',            (SELECT count(DISTINCT session_id) FROM ev),
    'page_views',          (SELECT count(*) FROM ev WHERE event_type = 'page_view'),
    'events',              (SELECT count(*) FROM ev),
    'avg_session_seconds', (SELECT coalesce(round(avg(dur)), 0) FROM sess),
    'bounce_rate',         (SELECT coalesce(round(100.0 * count(*) FILTER (WHERE n = 1) / nullif(count(*), 0)), 0) FROM sess),
    'online',              (SELECT count(DISTINCT session_id) FROM human
                             WHERE timestamp >= now() - interval '5 minutes'),
    'likely_bots',         (SELECT count(*) FROM analytics_events e, bounds b
                             WHERE (b.since IS NULL OR e.timestamp >= b.since)
                               AND (coalesce(e.is_bot, false) OR (coalesce(e.browser, '') = '' AND coalesce(e.os, '') = '')))
  ),
  'previous', (SELECT jsonb_build_object(
    'visitors',   count(DISTINCT anonymous_user_id),
    'sessions',   count(DISTINCT session_id),
    'page_views', count(*) FILTER (WHERE event_type = 'page_view')
  ) FROM prev WHERE (SELECT since FROM bounds) IS NOT NULL),
  -- daily series; hourly when looking at a single day
  'traffic', coalesce((SELECT jsonb_agg(jsonb_build_object('date', t, 'views', v, 'visitors', u) ORDER BY t) FROM (
    SELECT to_char(date_trunc(CASE WHEN p_days = 1 THEN 'hour' ELSE 'day' END, timestamp),
                   CASE WHEN p_days = 1 THEN 'YYYY-MM-DD"T"HH24:00' ELSE 'YYYY-MM-DD' END) AS t,
           count(*) FILTER (WHERE event_type = 'page_view') AS v,
           count(DISTINCT anonymous_user_id) AS u
      FROM ev GROUP BY 1) x), '[]'::jsonb),
  'countries', coalesce((SELECT jsonb_agg(jsonb_build_object('country', k, 'visitors', n) ORDER BY n DESC) FROM (
    SELECT coalesce(nullif(country, ''), 'Unknown') AS k, count(DISTINCT anonymous_user_id) AS n
      FROM ev GROUP BY 1 ORDER BY 2 DESC LIMIT 12) x), '[]'::jsonb),
  'cities', coalesce((SELECT jsonb_agg(jsonb_build_object('city', c, 'country', k, 'visitors', n) ORDER BY n DESC) FROM (
    SELECT city AS c, coalesce(country, '') AS k, count(DISTINCT anonymous_user_id) AS n
      FROM ev WHERE coalesce(city, '') <> '' GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 12) x), '[]'::jsonb),
  'locations', coalesce((SELECT jsonb_agg(jsonb_build_object('latitude', la, 'longitude', lo, 'city', c, 'country', k, 'visitors', n)) FROM (
    SELECT round(latitude::numeric, 2) AS la, round(longitude::numeric, 2) AS lo,
           coalesce(max(city), '') AS c, coalesce(max(country), '') AS k, count(DISTINCT anonymous_user_id) AS n
      FROM ev WHERE latitude IS NOT NULL AND longitude IS NOT NULL
     GROUP BY 1, 2 ORDER BY 5 DESC LIMIT 500) x), '[]'::jsonb),
  'browsers', coalesce((SELECT jsonb_agg(jsonb_build_object('browser', k, 'visitors', n) ORDER BY n DESC) FROM (
    -- family only: "Chrome 149.0.7827.55" -> "Chrome"
    SELECT coalesce(nullif(regexp_replace(browser, '\s+[0-9][0-9.]*$', ''), ''), 'Unknown') AS k,
           count(DISTINCT anonymous_user_id) AS n
      FROM ev GROUP BY 1 ORDER BY 2 DESC LIMIT 8) x), '[]'::jsonb),
  'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('device', k, 'visitors', n) ORDER BY n DESC) FROM (
    SELECT coalesce(nullif(device, ''), 'Unknown') AS k, count(DISTINCT anonymous_user_id) AS n
      FROM ev GROUP BY 1 ORDER BY 2 DESC LIMIT 6) x), '[]'::jsonb),
  'os', coalesce((SELECT jsonb_agg(jsonb_build_object('os', k, 'visitors', n) ORDER BY n DESC) FROM (
    SELECT coalesce(nullif(regexp_replace(os, '\s+[0-9][0-9.]*$', ''), ''), 'Unknown') AS k,
           count(DISTINCT anonymous_user_id) AS n
      FROM ev GROUP BY 1 ORDER BY 2 DESC LIMIT 8) x), '[]'::jsonb),
  -- where visitors came from: referrer host, external sites only
  'referrers', coalesce((SELECT jsonb_agg(jsonb_build_object('source', k, 'visitors', n) ORDER BY n DESC) FROM (
    SELECT coalesce(nullif(substring(referrer FROM '^https?://(?:www\.)?([^/:?#]+)'), ''), 'Direct') AS k,
           count(DISTINCT anonymous_user_id) AS n
      FROM ev WHERE event_type = 'page_view'
       AND coalesce(referrer, '') !~* '^https?://((www\.)?orbica\.space|localhost|127\.0\.0\.1)'
     GROUP BY 1 ORDER BY 2 DESC LIMIT 10) x), '[]'::jsonb),
  'top_pages', coalesce((SELECT jsonb_agg(jsonb_build_object('path', p, 'views', n) ORDER BY n DESC) FROM (
    SELECT path AS p, count(*) AS n FROM ev WHERE event_type = 'page_view' AND path IS NOT NULL
     GROUP BY 1 ORDER BY 2 DESC LIMIT 10) x), '[]'::jsonb),
  'top_rockets', coalesce((SELECT jsonb_agg(jsonb_build_object('path', p, 'views', n) ORDER BY n DESC) FROM (
    SELECT path AS p, count(*) AS n FROM ev WHERE path LIKE '/rockets/%'
     GROUP BY 1 ORDER BY 2 DESC LIMIT 10) x), '[]'::jsonb),
  'top_satellites', coalesce((SELECT jsonb_agg(jsonb_build_object('path', p, 'views', n) ORDER BY n DESC) FROM (
    SELECT path AS p, count(*) AS n FROM ev WHERE path LIKE '/satellites/%'
     GROUP BY 1 ORDER BY 2 DESC LIMIT 10) x), '[]'::jsonb),
  'searches', coalesce((SELECT jsonb_agg(jsonb_build_object('search_term', k, 'searches', n) ORDER BY n DESC) FROM (
    SELECT lower(trim(payload->>'query')) AS k, count(*) AS n FROM ev
     WHERE event_type = 'search' AND coalesce(trim(payload->>'query'), '') <> ''
     GROUP BY 1 ORDER BY 2 DESC LIMIT 10) x), '[]'::jsonb),
  -- latest activity, newest first (live feed)
  'recent', coalesce((SELECT jsonb_agg(jsonb_build_object('timestamp', ts, 'event_type', et, 'path', p,
                                                          'city', c, 'country', k, 'device', d) ORDER BY ts DESC) FROM (
    SELECT timestamp AS ts, event_type AS et, path AS p, city AS c, country AS k, device AS d
      FROM human ORDER BY timestamp DESC LIMIT 15) x), '[]'::jsonb)
);
$$;

REVOKE ALL ON FUNCTION public.admin_analytics(int) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.admin_analytics(int) FROM anon, authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.admin_analytics(int) TO service_role;
  END IF;
END $$;
