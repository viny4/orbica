-- ORBICA — page-view ingest through Supabase (replaces the Go API's POST /track).
--
-- The tracker used to post to the Go API on Render. That service has been
-- suspended since 2026-10-29, so analytics_events received nothing after that
-- day. The rest of the site already reads Supabase RPCs; this moves the write
-- side there too.
--
-- Same trust model as the Go handler: the body supplies only what the browser
-- knows (ids, path, referrer, UA-parsed browser/os/device, screen). Everything
-- server-authoritative comes from the request headers Supabase's edge adds:
-- country (cf-ipcountry), a SHA-256 of the client IP (cf-connecting-ip, the
-- same hex format the Go service stored, so ip_hash stays comparable), the
-- Cloudflare ray id, and the bot flag from the User-Agent. The raw IP is never
-- stored. City/region/coordinates are left NULL: the Go service looked those up
-- from the IP, which a database function can't do.
--
-- Abuse limits: field lengths are capped, payloads over 4 KB are dropped, the
-- event type must be a short slug, and one IP gets at most 60 events a minute
-- (excess calls succeed silently, like the Go service's full buffer did).

CREATE INDEX IF NOT EXISTS idx_analytics_events_ip_hash_ts
    ON analytics_events (ip_hash, "timestamp");

CREATE OR REPLACE FUNCTION public.api_track_event(p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, extensions AS $fn$
DECLARE
    h       json := COALESCE(NULLIF(current_setting('request.headers', true), ''), '{}')::json;
    ip      text := NULLIF(btrim(split_part(COALESCE(h->>'cf-connecting-ip', h->>'x-forwarded-for', ''), ',', 1)), '');
    ua      text := lower(COALESCE(h->>'user-agent', ''));
    cc      text := upper(COALESCE(h->>'cf-ipcountry', ''));
    ev      text := left(btrim(COALESCE(p->>'event_type', '')), 64);
    uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    iphash  text;
BEGIN
    IF p IS NULL OR jsonb_typeof(p) <> 'object' OR ev !~ '^[a-z0-9_.:-]+$' THEN
        RETURN;
    END IF;

    IF ip IS NOT NULL THEN
        iphash := encode(digest(ip, 'sha256'), 'hex');
        IF (SELECT count(*) FROM analytics_events
             WHERE ip_hash = iphash AND "timestamp" > NOW() - INTERVAL '1 minute') >= 60 THEN
            RETURN;
        END IF;
    END IF;

    INSERT INTO analytics_events (
        "timestamp", anonymous_user_id, session_id, event_type, payload, path, referrer,
        country, browser, os, device, screen_resolution, is_bot, cf_ray, ip_hash, tracker_version
    ) VALUES (
        NOW(),
        CASE WHEN lower(p->>'anonymous_user_id') ~ uuid_re THEN (p->>'anonymous_user_id')::uuid ELSE gen_random_uuid() END,
        CASE WHEN lower(p->>'session_id') ~ uuid_re THEN (p->>'session_id')::uuid ELSE gen_random_uuid() END,
        ev,
        CASE WHEN pg_column_size(p->'payload') <= 4096 THEN p->'payload' END,
        left(p->>'path', 512),
        left(p->>'referrer', 1024),
        -- Cloudflare also sends placeholders (XX unknown, T1 Tor); keep real ISO codes only.
        CASE WHEN cc ~ '^[A-Z]{2}$' AND cc NOT IN ('XX', 'T1') THEN cc END,
        left(p->>'browser', 128),
        left(p->>'os', 128),
        left(p->>'device', 32),
        left(p->>'screen_resolution', 32),
        -- Same tokens as the Go isBotUA; an empty User-Agent counts as a bot.
        ua = '' OR ua ~ '(bot|crawler|spider|crawl|slurp|headless|python-requests|curl/|wget|go-http-client|java/|axios|node-fetch|okhttp|phantomjs|puppeteer|playwright|lighthouse|pingdom|uptimerobot|monitor|preview)',
        left(h->>'cf-ray', 64),
        iphash,
        left(COALESCE(NULLIF(p->>'tracker_version', ''), 'v2'), 16)
    );
END
$fn$;

REVOKE ALL ON FUNCTION public.api_track_event(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_track_event(jsonb) TO anon;

NOTIFY pgrst, 'reload schema';
