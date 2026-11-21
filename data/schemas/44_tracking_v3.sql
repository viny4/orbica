-- Tracking v3: Cloudflare request facts + bot scoring.
--
-- Page views now go through orbica.space's own /api/t endpoint (a Cloudflare
-- edge function). It adds what only Cloudflare knows about the request
-- (request.cf: network/ASN, city, coordinates, data centre, TLS…) and passes
-- it here with the browser's event. Only the service_role key may call
-- api_track_event_v3, so these server facts can't be forged by a browser.
-- The old api_track_event (anon) stays as the fallback.
--
-- Bot score 0-100 (higher = more bot-like), with the reasons kept in
-- bot_reasons. is_bot = score >= 50. Signals:
--   ua-bot 100       user agent names a bot/tool, or is empty
--   webdriver 80     navigator.webdriver (automation)
--   headless 60      headless browser hints
--   datacenter 50    request came from a hosting/cloud network (ASN)
--   ip-fanout 50     this IP showed 10+ different visitor ids in 24 h
--   no-ua-parse 40   browser and OS both unknown
-- Rollback: DROP FUNCTION api_track_event_v3(jsonb, jsonb); DROP TABLE datacenter_asns;
--           (the added columns are nullable and can stay)

ALTER TABLE analytics_events
  ADD COLUMN IF NOT EXISTS asn             int,
  ADD COLUMN IF NOT EXISTS as_org          text,
  ADD COLUMN IF NOT EXISTS colo            text,
  ADD COLUMN IF NOT EXISTS continent       text,
  ADD COLUMN IF NOT EXISTS region_code     text,
  ADD COLUMN IF NOT EXISTS postal_code     text,
  ADD COLUMN IF NOT EXISTS metro_code      text,
  ADD COLUMN IF NOT EXISTS cf_timezone     text,
  ADD COLUMN IF NOT EXISTS is_eu           boolean,
  ADD COLUMN IF NOT EXISTS http_protocol   text,
  ADD COLUMN IF NOT EXISTS tls_version     text,
  ADD COLUMN IF NOT EXISTS client_tcp_rtt  int,
  ADD COLUMN IF NOT EXISTS accept_language text,
  ADD COLUMN IF NOT EXISTS is_datacenter   boolean,
  ADD COLUMN IF NOT EXISTS bot_score       smallint,
  ADD COLUMN IF NOT EXISTS bot_reasons     text[],
  ADD COLUMN IF NOT EXISTS signals         jsonb;

-- Hosting / cloud networks. Visitors from these are servers, not people.
CREATE TABLE IF NOT EXISTS datacenter_asns (
  asn  int PRIMARY KEY,
  name text NOT NULL
);
ALTER TABLE datacenter_asns ENABLE ROW LEVEL SECURITY;
INSERT INTO datacenter_asns (asn, name) VALUES
  (16509, 'Amazon AWS'), (14618, 'Amazon AWS'), (8987, 'Amazon AWS'),
  (15169, 'Google'), (396982, 'Google Cloud'), (19527, 'Google'),
  (8075, 'Microsoft Azure'), (8068, 'Microsoft'),
  (31898, 'Oracle Cloud'), (13335, 'Cloudflare'), (209242, 'Cloudflare WARP'),
  (14061, 'DigitalOcean'), (63949, 'Akamai Linode'), (20473, 'Vultr/Choopa'),
  (16276, 'OVH'), (24940, 'Hetzner'), (213230, 'Hetzner Cloud'), (51167, 'Contabo'),
  (12876, 'Scaleway'), (60781, 'LeaseWeb'), (16265, 'LeaseWeb'), (28753, 'LeaseWeb'),
  (9009, 'M247'), (174, 'Cogent'), (40021, 'Contabo US'), (36352, 'ColoCrossing'),
  (46606, 'Unified Layer'), (26496, 'GoDaddy'), (398101, 'GoDaddy'),
  (45102, 'Alibaba Cloud'), (37963, 'Alibaba Cloud'), (134963, 'Alibaba Cloud'),
  (132203, 'Tencent Cloud'), (45090, 'Tencent Cloud'), (133478, 'Tencent Cloud'),
  (136907, 'Huawei Cloud'), (55990, 'Huawei Cloud'), (265443, 'Huawei Cloud'),
  (38365, 'Baidu Cloud'), (55967, 'Baidu Cloud'), (4808, 'China Unicom IDC'),
  (58466, 'China Telecom IDC'), (23724, 'China Telecom IDC'), (140096, 'ByteDance'),
  (396986, 'ByteDance'), (138699, 'ByteDance'), (137718, 'Volcano Engine'),
  (135377, 'UCloud HK'), (59019, 'UCloud'), (133199, 'SonderCloud HK'),
  (55933, 'Cloudie HK'), (152194, 'CTG Server HK'), (64050, 'BGPNET HK'),
  (21859, 'Zenlayer'), (62904, 'Eonix'), (8100, 'QuadraNet'), (29802, 'HVC'),
  (35916, 'MULTACOM'), (19318, 'Interserver'), (7922, 'Comcast Business IDC'),
  (54825, 'Packet/Equinix Metal'), (397423, 'Tier.Net'), (62567, 'DigitalOcean'),
  (200373, '3xK'), (211252, 'Delis'), (49981, 'WorldStream'), (50673, 'Serverius'),
  (206264, 'Amarutu'), (44477, 'Stark Industries'), (210644, 'AEZA'),
  (207713, 'GIR'), (9370, 'Sakura Internet'), (7506, 'GMO Internet'),
  (2914, 'NTT'), (4785, 'xTom'), (3214, 'xTom'), (6939, 'Hurricane Electric')
ON CONFLICT (asn) DO NOTHING;

-- Hosting-looking network names catch the long tail the list misses.
CREATE OR REPLACE FUNCTION public.is_hosting_network(p_asn int, p_org text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM datacenter_asns WHERE asn = p_asn)
      OR coalesce(p_org, '') ~* '(hosting|cloud|data ?cent(er|re)|server|vps|colo(cation)?|dedicated|compute|amazon|google|microsoft|alibaba|tencent|huawei|oracle|digitalocean|linode|vultr|ovh|hetzner|contabo|leaseweb|scaleway)'
$$;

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

-- Backfill what we can for older rows (no network data for them): score the
-- user-agent and IP-fanout signals so the dashboard's history is cleaner too.
WITH fan AS (
  SELECT ip_hash, date_trunc('day', "timestamp") AS d
    FROM analytics_events WHERE ip_hash IS NOT NULL
   GROUP BY 1, 2 HAVING count(DISTINCT anonymous_user_id) >= 10
)
UPDATE analytics_events e SET
  bot_reasons = array_remove(ARRAY[
                  CASE WHEN e.is_bot THEN 'ua-bot' END,
                  CASE WHEN f.ip_hash IS NOT NULL THEN 'ip-fanout' END,
                  CASE WHEN coalesce(e.browser, '') = '' AND coalesce(e.os, '') = '' THEN 'no-ua-parse' END], NULL),
  bot_score = least(100, (CASE WHEN e.is_bot THEN 100 ELSE 0 END)
                       + (CASE WHEN f.ip_hash IS NOT NULL THEN 50 ELSE 0 END)
                       + (CASE WHEN coalesce(e.browser, '') = '' AND coalesce(e.os, '') = '' THEN 40 ELSE 0 END)),
  is_bot = e.is_bot OR f.ip_hash IS NOT NULL
FROM analytics_events e2
LEFT JOIN fan f ON f.ip_hash = e2.ip_hash AND f.d = date_trunc('day', e2."timestamp")
WHERE e.id = e2.id AND e."timestamp" = e2."timestamp" AND e.bot_score IS NULL;

-- Dashboard: page_exit beacons (v3) must not count as page views or feed rows.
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
    SELECT path AS p, count(*) AS n FROM ev WHERE event_type = 'page_view' AND path LIKE '/rockets/%'
     GROUP BY 1 ORDER BY 2 DESC LIMIT 10) x), '[]'::jsonb),
  'top_satellites', coalesce((SELECT jsonb_agg(jsonb_build_object('path', p, 'views', n) ORDER BY n DESC) FROM (
    SELECT path AS p, count(*) AS n FROM ev WHERE event_type = 'page_view' AND path LIKE '/satellites/%'
     GROUP BY 1 ORDER BY 2 DESC LIMIT 10) x), '[]'::jsonb),
  'searches', coalesce((SELECT jsonb_agg(jsonb_build_object('search_term', k, 'searches', n) ORDER BY n DESC) FROM (
    SELECT lower(trim(payload->>'query')) AS k, count(*) AS n FROM ev
     WHERE event_type = 'search' AND coalesce(trim(payload->>'query'), '') <> ''
     GROUP BY 1 ORDER BY 2 DESC LIMIT 10) x), '[]'::jsonb),
  -- latest activity, newest first (live feed)
  'recent', coalesce((SELECT jsonb_agg(jsonb_build_object('timestamp', ts, 'event_type', et, 'path', p,
                                                          'city', c, 'country', k, 'device', d) ORDER BY ts DESC) FROM (
    SELECT timestamp AS ts, event_type AS et, path AS p, city AS c, country AS k, device AS d
      FROM human WHERE event_type <> 'page_exit' ORDER BY timestamp DESC LIMIT 15) x), '[]'::jsonb)
);
$$;

