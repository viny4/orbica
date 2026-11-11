-- ORBICA — hourly watchdog inside the database (pg_cron + pg_net).
--
-- GitHub's scheduler delays or skips the 6-hourly sync (one slot ran 4.5 h late
-- on 2026-11-10), and nothing watched the site itself. The database is always
-- on, so it runs the checks:
--
--   1. Missed sync: no `refresh-run` row in sync_logs for 7 h -> start sync.yml
--      through the GitHub API (needs the `github_actions_token` vault secret: a
--      fine-grained token with Actions read/write on viny4/orbica) and tell
--      Telegram. Repeats at most every 3 h while the gap lasts. Never fires
--      within an hour of a run, which LL2's free tier would reject anyway.
--   2. Uptime: GET https://orbica.space each hour. pg_net is asynchronous, so
--      each run judges the previous run's probe. Two failures in a row ->
--      alert; first success after that -> "back up" note.
--
-- Secrets live in Supabase Vault (never in this file or the repo):
--   telegram_bot_token, telegram_chat_id, github_actions_token (optional)
-- Everything is in the `ops` schema, which PostgREST does not expose.

CREATE EXTENSION IF NOT EXISTS pg_net;
CREATE EXTENSION IF NOT EXISTS pg_cron;

CREATE SCHEMA IF NOT EXISTS ops;
REVOKE ALL ON SCHEMA ops FROM PUBLIC;

CREATE TABLE IF NOT EXISTS ops.watchdog_state (
    key        text PRIMARY KEY,
    value      text,
    updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION ops.secret(p_name text) RETURNS text
LANGUAGE sql STABLE AS $fn$
    SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = p_name LIMIT 1
$fn$;

CREATE OR REPLACE FUNCTION ops.state_get(p_key text) RETURNS text
LANGUAGE sql STABLE AS $fn$
    SELECT value FROM ops.watchdog_state WHERE key = p_key
$fn$;

CREATE OR REPLACE FUNCTION ops.state_set(p_key text, p_value text) RETURNS void
LANGUAGE sql AS $fn$
    INSERT INTO ops.watchdog_state (key, value, updated_at) VALUES (p_key, p_value, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
$fn$;

-- Queue a Telegram message (pg_net sends it after the transaction commits).
CREATE OR REPLACE FUNCTION ops.telegram(p_text text) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE
    token text := ops.secret('telegram_bot_token');
    chat  text := ops.secret('telegram_chat_id');
BEGIN
    IF token IS NULL OR chat IS NULL THEN
        RAISE NOTICE 'telegram not configured: %', p_text;
        RETURN;
    END IF;
    PERFORM net.http_post(
        url := 'https://api.telegram.org/bot' || token || '/sendMessage',
        body := jsonb_build_object('chat_id', chat, 'text', p_text,
                                   'disable_web_page_preview', true),
        timeout_milliseconds := 10000);
END
$fn$;

CREATE OR REPLACE FUNCTION ops.watchdog() RETURNS text
LANGUAGE plpgsql AS $fn$
DECLARE
    last_run      timestamptz;
    hours_since   numeric;
    last_dispatch timestamptz := ops.state_get('last_dispatch')::timestamptz;
    gh_token      text := ops.secret('github_actions_token');
    probe_id      bigint := ops.state_get('uptime_probe_id')::bigint;
    fails         int := COALESCE(ops.state_get('uptime_failures')::int, 0);
    resp          record;
    ok            boolean;
    outcome       text := '';
BEGIN
    -- 1. Missed sync -------------------------------------------------------
    SELECT max(timestamp) INTO last_run FROM sync_logs WHERE job_name = 'refresh-run';
    hours_since := round(EXTRACT(EPOCH FROM NOW() - last_run) / 3600, 1);

    IF hours_since > 7 AND (last_dispatch IS NULL OR last_dispatch < NOW() - INTERVAL '3 hours') THEN
        IF gh_token IS NOT NULL THEN
            PERFORM net.http_post(
                url := 'https://api.github.com/repos/viny4/orbica/actions/workflows/sync.yml/dispatches',
                body := '{"ref":"main"}'::jsonb,
                headers := jsonb_build_object(
                    'Authorization', 'Bearer ' || gh_token,
                    'Accept', 'application/vnd.github+json',
                    'X-GitHub-Api-Version', '2022-11-28',
                    'User-Agent', 'orbica-watchdog',
                    'Content-Type', 'application/json'),
                timeout_milliseconds := 15000);
            PERFORM ops.telegram(format(
                '⏰ No Orbica sync for %s h (last finished %s UTC). Started a sync on GitHub.',
                hours_since, to_char(last_run AT TIME ZONE 'UTC', 'Mon DD HH24:MI')));
        ELSE
            PERFORM ops.telegram(format(
                '⏰ No Orbica sync for %s h (last finished %s UTC). Add the github_actions_token vault secret so the watchdog can start one.',
                hours_since, to_char(last_run AT TIME ZONE 'UTC', 'Mon DD HH24:MI')));
        END IF;
        PERFORM ops.state_set('last_dispatch', NOW()::text);
        outcome := outcome || format('sync stale %s h, dispatched; ', hours_since);
    END IF;

    -- 2. Uptime: judge the previous probe, then send the next one ----------
    IF probe_id IS NOT NULL THEN
        SELECT status_code, timed_out, error_msg INTO resp
          FROM net._http_response WHERE id = probe_id;
        IF FOUND THEN
            ok := resp.status_code BETWEEN 200 AND 399 AND NOT COALESCE(resp.timed_out, false);
            IF ok THEN
                IF fails >= 2 THEN
                    PERFORM ops.telegram('✅ orbica.space is back up.');
                END IF;
                fails := 0;
            ELSE
                fails := fails + 1;
                IF fails = 2 THEN
                    PERFORM ops.telegram(format(
                        '🔴 orbica.space failed two checks in a row (%s).',
                        COALESCE('HTTP ' || resp.status_code, CASE WHEN resp.timed_out THEN 'timed out' END,
                                 resp.error_msg, 'no response')));
                END IF;
            END IF;
            PERFORM ops.state_set('uptime_failures', fails::text);
            outcome := outcome || format('site %s (failures %s); ', CASE WHEN ok THEN 'up' ELSE 'DOWN' END, fails);
        END IF;
    END IF;
    PERFORM ops.state_set('uptime_probe_id',
        net.http_get(url := 'https://orbica.space/', timeout_milliseconds := 20000)::text);

    RETURN COALESCE(NULLIF(outcome, ''), 'ok');
END
$fn$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ops FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ops FROM PUBLIC;

-- Hourly at :17, clear of the :00 sync slots. cron.schedule replaces a job
-- with the same name, so re-running this file is safe.
SELECT cron.schedule('orbica-watchdog', '17 * * * *', 'SELECT ops.watchdog()');
