-- Bot scoring: catch headless scrapers that send no Accept-Language.
--
-- In Nov 2026 the admin dashboard showed ~300 "visitors" a day that were
-- scrapers: one deep /satellites page each, 0 s, all "Direct", odd screen
-- sizes (1600x1600, 1378x1287…), US/HK/SG/CN. They came through /api/t but
-- scored 0: their user agent is a normal Chrome and they don't expose
-- webdriver/headless hints. What they all lack is an Accept-Language header,
-- which every real browser sends. New signals:
--   no-accept-language 50   (alone makes is_bot)
--   no-network         20   (Cloudflare gave no ASN for the request)
--
-- Same function as 44_tracking_v3.sql plus these two rules, then past v3 rows
-- without Accept-Language are re-scored the same way.
-- Only page views are checked (page_exit beacons may be sent without it).
-- Rollback: re-apply the function from 44_tracking_v3.sql, then
--   UPDATE analytics_events SET is_bot = (bot_score - 50) >= 50, bot_score = bot_score - 50,
--          bot_reasons = array_remove(bot_reasons, 'no-accept-language')
--    WHERE 'no-accept-language' = ANY(bot_reasons);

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
    IF dc THEN score := score + 50; why := array_append(why, 'datacenter'); END IF;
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

-- Sanity numbers in the migration log: how many visitors get caught, and how
-- many of those viewed more than one page (should be ~none for scrapers).
SELECT count(DISTINCT anonymous_user_id) AS caught_visitors,
       count(*) AS caught_page_views
  FROM analytics_events
 WHERE tracker_version = 'v3' AND event_type = 'page_view' AND NOT coalesce(is_bot, false)
   AND coalesce(btrim(accept_language), '') = '';
SELECT count(*) AS caught_multi_page_visitors FROM (
  SELECT anonymous_user_id FROM analytics_events
   WHERE tracker_version = 'v3' AND event_type = 'page_view' AND NOT coalesce(is_bot, false)
     AND coalesce(btrim(accept_language), '') = ''
   GROUP BY 1 HAVING count(*) > 1) x;

-- Re-score past v3 page views the same way (reversible via the reason tag).
UPDATE analytics_events
   SET bot_score   = least(coalesce(bot_score, 0) + 50, 100),
       bot_reasons = array_append(coalesce(bot_reasons, '{}'), 'no-accept-language'),
       is_bot      = true
 WHERE tracker_version = 'v3' AND event_type = 'page_view'
   AND coalesce(btrim(accept_language), '') = ''
   AND NOT ('no-accept-language' = ANY(coalesce(bot_reasons, '{}')));
