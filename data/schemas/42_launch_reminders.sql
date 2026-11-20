-- ORBICA — launch countdown reminders (T-24 h, T-1 h) and "webcast is up"
-- alerts, sent straight from the database (pg_cron + pg_net, like the
-- watchdog in 21_ops_watchdog.sql), so they need no GitHub Actions minutes.
-- Each reminder is recorded in activity_events (dedupe_key: once per launch)
-- and marked sent, so the Python flush never repeats it.
--
-- Rollback: SELECT cron.unschedule('orbica-launch-reminders');
--           DROP TRIGGER trg_launch_webcast ON launch_events; DROP FUNCTION launch_webcast();
--           DROP FUNCTION ops.launch_reminders(), ops.telegram_html(text, text, text), ops.html(text);

CREATE SCHEMA IF NOT EXISTS ops;

CREATE OR REPLACE FUNCTION ops.html(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $fn$
    SELECT replace(replace(replace(coalesce(p, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;')
$fn$;

-- Telegram HTML message with an optional link button.
CREATE OR REPLACE FUNCTION ops.telegram_html(p_text text, p_button text DEFAULT NULL, p_url text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE
    token text := ops.secret('telegram_bot_token');
    chat  text := ops.secret('telegram_chat_id');
    body  jsonb;
BEGIN
    IF token IS NULL OR chat IS NULL THEN
        RAISE NOTICE 'telegram not configured: %', p_text;
        RETURN;
    END IF;
    body := jsonb_build_object('chat_id', chat, 'text', p_text, 'parse_mode', 'HTML', 'disable_web_page_preview', true);
    IF p_url IS NOT NULL THEN
        body := body || jsonb_build_object('reply_markup', jsonb_build_object('inline_keyboard',
                    jsonb_build_array(jsonb_build_array(jsonb_build_object('text', p_button, 'url', p_url)))));
    END IF;
    PERFORM net.http_post(url := 'https://api.telegram.org/bot' || token || '/sendMessage',
                          body := body, timeout_milliseconds := 10000);
END
$fn$;

CREATE OR REPLACE FUNCTION ops.launch_reminders() RETURNS int
LANGUAGE plpgsql AS $fn$
DECLARE
    r record;
    n int := 0;
    tag text;
    label text;
    msg text;
BEGIN
    FOR r IN
        SELECT l.id, l.name, l.launch_time, l.video_url, rv.name AS rocket, s.name AS site,
               CASE WHEN l.launch_time <= now() + interval '1 hour' THEN 't1' ELSE 't24' END AS stage
          FROM launch_events l
          LEFT JOIN rocket_vehicles rv ON rv.id = l.rocket_id
          LEFT JOIN launch_sites s ON s.id = l.launch_site_id
         WHERE l.outcome = 'upcoming' AND l.launch_time BETWEEN now() AND now() + interval '24 hours'
    LOOP
        tag := 'launch.' || r.stage || ':' || r.id;
        CONTINUE WHEN EXISTS (SELECT 1 FROM activity_events WHERE dedupe_key = tag);
        label := CASE r.stage WHEN 't1' THEN 'LIFTOFF IN UNDER AN HOUR' ELSE 'LAUNCH IN THE NEXT 24 HOURS' END;
        msg := CASE r.stage WHEN 't1' THEN '🔥' ELSE '⏳' END || ' <b>' || label || '</b>' || chr(10)
            || '<b>' || ops.html(r.name) || '</b>' || chr(10) || '━━━━━━━━━━━━━━' || chr(10)
            || '▸ <b>Time:</b> ' || to_char(r.launch_time AT TIME ZONE 'UTC', 'Dy DD Mon, HH24:MI') || ' UTC · '
            || to_char(r.launch_time AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') || ' IST' || chr(10)
            || '▸ <b>In:</b> ' || CASE WHEN r.launch_time - now() < interval '1 hour'
                                       THEN extract(minute FROM r.launch_time - now())::int || ' min'
                                       ELSE floor(extract(epoch FROM r.launch_time - now()) / 3600)::int || ' h '
                                            || extract(minute FROM r.launch_time - now())::int || ' min' END
            || coalesce(chr(10) || '▸ <b>Rocket:</b> ' || ops.html(r.rocket), '')
            || coalesce(chr(10) || '▸ <b>Site:</b> ' || ops.html(r.site), '')
            || CASE WHEN r.video_url IS NOT NULL THEN chr(10) || '▸ <b>Webcast:</b> <a href="' || ops.html(r.video_url) || '">watch</a>' ELSE '' END;
        INSERT INTO activity_events (kind, severity, entity_type, entity_id, title, details, source, dedupe_key, sent_at, attempts)
        VALUES ('launch.countdown', 'notice', 'launch', r.id::text, r.name,
                jsonb_build_object('stage', r.stage, 'launch_time', r.launch_time), 'Orbica database · pg_cron', tag, now(), 1)
        ON CONFLICT (dedupe_key) DO NOTHING;
        PERFORM ops.telegram_html(msg, '🚀 Open launch', 'https://orbica.space/launches/' || r.id);
        n := n + 1;
        EXIT WHEN n >= 10;  -- never flood the chat
    END LOOP;
    RETURN n;
END
$fn$;

-- Webcast link appears for a launch in the next 2 days → queue an alert (sent by the Python flush).
CREATE OR REPLACE FUNCTION launch_webcast() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
    IF NEW.video_url IS NOT NULL AND NEW.video_url IS DISTINCT FROM OLD.video_url AND OLD.video_url IS NULL
       AND NEW.launch_time BETWEEN now() - interval '6 hours' AND now() + interval '2 days' THEN
        INSERT INTO activity_events (kind, severity, entity_type, entity_id, title, details, source, dedupe_key)
        VALUES ('launch.webcast', 'notice', 'launch', NEW.id::text, NEW.name,
                jsonb_build_object('video_url', NEW.video_url, 'launch_time', NEW.launch_time),
                'Launch Library 2', 'launch.webcast:' || NEW.id)
        ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
    RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS trg_launch_webcast ON launch_events;
CREATE TRIGGER trg_launch_webcast AFTER UPDATE OF video_url ON launch_events
    FOR EACH ROW EXECUTE FUNCTION launch_webcast();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('orbica-launch-reminders', '*/10 * * * *', 'SELECT ops.launch_reminders()');
  END IF;
END
$$;
