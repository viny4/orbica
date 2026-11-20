-- ORBICA — ops_logs: one place every job, workflow and audit check writes to.
-- Kept for 7 days (pg_cron purge below). The daily audit and the AI auto-fix
-- workflow read the errors from here; Telegram alerts go through
-- activity_events (34_activity_events.sql) as before.
--
-- Rollback: SELECT cron.unschedule('orbica-ops-logs-purge'); DROP TABLE ops_logs;

CREATE TABLE IF NOT EXISTS ops_logs (
  id          bigserial PRIMARY KEY,
  ts          timestamptz NOT NULL DEFAULT now(),
  level       text NOT NULL DEFAULT 'info' CHECK (level IN ('debug', 'info', 'warning', 'error', 'critical')),
  source      text NOT NULL,          -- workflow or module, e.g. sync.yml, audit.tracker
  job         text,                   -- step / check name
  message     text NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}',
  fingerprint text,                   -- same problem → same fingerprint (groups repeats, one fix PR)
  run_url     text,
  fix_pr_url  text                    -- set when the auto-fix opened a PR for this fingerprint
);
CREATE INDEX IF NOT EXISTS ops_logs_ts ON ops_logs (ts DESC);
CREATE INDEX IF NOT EXISTS ops_logs_problems ON ops_logs (fingerprint, ts DESC) WHERE level IN ('error', 'critical');
ALTER TABLE ops_logs ENABLE ROW LEVEL SECURITY; -- no public policies: operator-only

-- Daily at 03:05 UTC: drop anything older than 7 days.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('orbica-ops-logs-purge', '5 3 * * *',
                          $q$DELETE FROM ops_logs WHERE ts < now() - interval '7 days'$q$);
  END IF;
END
$$;
