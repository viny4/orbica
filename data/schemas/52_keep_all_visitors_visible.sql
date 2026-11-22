-- Keep every visitor visible; data-centre traffic alone is only "suspicious".
--
-- A real admin on a company network routed through Microsoft (AS8075) had all
-- events scored 50 for `datacenter` alone and vanished from the dashboard.
-- 1. api_track_event_v3: datacenter is +30, not +50. On its own it now marks a
--    visitor Suspicious; with any other sign (no Accept-Language, automation,
--    ip-fanout, unparseable UA) it still reaches 50 = bot.
-- 2. Past v3 events with a datacenter reason lose those 20 points and are
--    re-judged (is_bot = score >= 50).
-- 3. admin_visitors returns bots too, with is_bot / bot_reasons per visitor,
--    so the dashboard can label instead of hide. Limit raised to 2000.
-- Rollback: re-apply 48 (track function) and 46 (admin_visitors); then
--   UPDATE analytics_events SET bot_score = least(bot_score + 20, 100), is_bot = bot_score + 20 >= 50
--    WHERE tracker_version = 'v3' AND 'datacenter' = ANY(bot_reasons);

CREATE OR REPLACE FUNCTION public.api_track_event_v3(p jsonb, s jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, extensions AS $fn$
DECLARE
    ip      text := nullif(btrim(s->>'ip'), '');
    ua      text := lower(coalesce(s->>'user_agent', ''));
    cc      text := upper(coalesce(s->>'country', ''));
    ev      text := left(btrim(coalesce(p->>'event_type', '')), 64);
    sig     jsonb := CASE WHEN jsonb_typeof(p->'signals') = 'object' AND pg_column_size(p->'signals') <= 2048 THEN p->'signals' END;
    asn_v   int := CASE WHEN s->>'asn' ~ '^[0-9]{1,10}$' THEN (s->>'asn')::int END;
    org     text := left(s->>'as_org', 128);
    uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    anon    uuid := CASE WHEN lower(p->>'anonymous_user_id') ~ uuid_re THEN (p->>'anonymous_user_id')::uuid ELSE gen_random_uuid() END;
    iphash  text;
    dc      boolean;
    score   int := 0;
    why     text[] := '{}';
BEGIN
    IF p IS NULL OR jsonb_typeof(p) <> 'object' OR ev !~ '^[a-z0-9_.:-]+$' THEN
        RETURN;
    END IF;

    IF ip IS NOT NULL THEN
        iphash := encode(digest(ip, 'sha256'), 'hex');
        IF (SELECT count(*) FROM analytics_events
             WHERE ip_hash = iphash AND "timestamp" > now() - interval '1 minute') >= 60 THEN
            RETURN;
        END IF;
    END IF;

    dc := is_hosting_network(asn_v, org);

    IF ua = '' OR ua ~ '(bot|crawler|spider|crawl|slurp|headless|python-requests|curl/|wget|go-http-client|java/|axios|node-fetch|okhttp|phantomjs|puppeteer|playwright|lighthouse|pingdom|uptimerobot|monitor|preview)' THEN
        score := score + 100; why := array_append(why, 'ua-bot');
    END IF;
    IF (sig->>'webdriver')::boolean IS TRUE THEN score := score + 80; why := array_append(why, 'webdriver'); END IF;
    IF (sig->>'headless')::boolean IS TRUE THEN score := score + 60; why := array_append(why, 'headless'); END IF;
    IF dc THEN score := score + 30; why := array_append(why, 'datacenter'); END IF;
    IF iphash IS NOT NULL AND (SELECT count(DISTINCT anonymous_user_id) FROM analytics_events
                                WHERE ip_hash = iphash AND "timestamp" > now() - interval '24 hours'
                                  AND anonymous_user_id <> anon) >= 9 THEN
        score := score + 50; why := array_append(why, 'ip-fanout');
    END IF;
    IF coalesce(p->>'browser', '') = '' AND coalesce(p->>'os', '') = '' THEN
        score := score + 40; why := array_append(why, 'no-ua-parse');
    END IF;
    IF ev = 'page_view' AND coalesce(btrim(s->>'accept_language'), '') = '' THEN
        score := score + 50; why := array_append(why, 'no-accept-language');
    END IF;
    IF asn_v IS NULL THEN
        score := score + 20; why := array_append(why, 'no-network');
    END IF;
    score := least(score, 100);

    INSERT INTO analytics_events (
        "timestamp", anonymous_user_id, session_id, event_type, payload, path, referrer,
        country, city, region, latitude, longitude,
        browser, os, device, screen_resolution, is_bot, cf_ray, ip_hash, tracker_version,
        asn, as_org, colo, continent, region_code, postal_code, metro_code, cf_timezone, is_eu,
        http_protocol, tls_version, client_tcp_rtt, accept_language,
        is_datacenter, bot_score, bot_reasons, signals
    ) VALUES (
        now(), anon,
        CASE WHEN lower(p->>'session_id') ~ uuid_re THEN (p->>'session_id')::uuid ELSE gen_random_uuid() END,
        ev,
        CASE WHEN pg_column_size(p->'payload') <= 4096 THEN p->'payload' END,
        left(p->>'path', 512),
        left(p->>'referrer', 1024),
        CASE WHEN cc ~ '^[A-Z]{2}$' AND cc NOT IN ('XX', 'T1') THEN cc END,
        left(s->>'city', 128),
        left(s->>'region', 128),
        CASE WHEN s->>'latitude' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (s->>'latitude')::double precision END,
        CASE WHEN s->>'longitude' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (s->>'longitude')::double precision END,
        left(p->>'browser', 128),
        left(p->>'os', 128),
        left(p->>'device', 32),
        left(p->>'screen_resolution', 32),
        score >= 50,
        left(s->>'ray', 64),
        iphash,
        'v3',
        asn_v, org,
        left(s->>'colo', 8),
        left(s->>'continent', 4),
        left(s->>'region_code', 16),
        left(s->>'postal_code', 16),
        left(s->>'metro_code', 16),
        left(s->>'timezone', 64),
        (s->>'is_eu')::boolean,
        left(s->>'http_protocol', 16),
        left(s->>'tls_version', 16),
        CASE WHEN s->>'client_tcp_rtt' ~ '^[0-9]{1,6}$' THEN (s->>'client_tcp_rtt')::int END,
        left(s->>'accept_language', 256),
        dc, score, why, sig
    );
END
$fn$;

REVOKE ALL ON FUNCTION public.api_track_event_v3(jsonb, jsonb) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.api_track_event_v3(jsonb, jsonb) FROM anon, authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.api_track_event_v3(jsonb, jsonb) TO service_role;
  END IF;
END $$;


-- Re-judge past data-centre hits under the new weight.
UPDATE analytics_events
   SET bot_score = greatest(bot_score - 20, 0),
       is_bot    = greatest(bot_score - 20, 0) >= 50
 WHERE tracker_version = 'v3' AND 'datacenter' = ANY(coalesce(bot_reasons, '{}'));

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
         coalesce(st.time_spent, 0) AS time_spent,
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
      'suspicious', suspicious, 'online', online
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
