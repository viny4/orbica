-- Activity events: one outbox for everything Orbica should tell its operator
-- (Telegram). Producers only INSERT; services/pipeline/src/notify.py delivers
-- unsent rows with retries and marks them sent, so a Telegram outage delays
-- messages instead of losing them. dedupe_key stops the same fact from being
-- reported twice. Rows are kept as the history of what happened.
--
-- Producers:
--   - triggers below: launch announced, launch time moved, launch outcome
--     changed, a schema migration applied
--   - CI (push to main): code changes and test results
--   - the sync workflow: each run's summary and failures
--
-- Rollback: DROP TRIGGER trg_launch_activity ON launch_events;
--           DROP TRIGGER trg_migration_activity ON schema_migrations;
--           DROP FUNCTION launch_activity(), migration_activity();
--           DROP TABLE activity_events;

CREATE TABLE IF NOT EXISTS activity_events (
  id          bigserial PRIMARY KEY,
  kind        text NOT NULL,                 -- e.g. launch.time_changed, code.push, sync.run, db.migration
  severity    text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'notice', 'warning', 'critical')),
  entity_type text,
  entity_id   text,
  title       text NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}',   -- previous / new values, source, why, impact
  source      text,
  dedupe_key  text UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  attempts    int NOT NULL DEFAULT 0,
  last_error  text
);
CREATE INDEX IF NOT EXISTS activity_events_unsent ON activity_events (created_at) WHERE sent_at IS NULL;
CREATE INDEX IF NOT EXISTS activity_events_entity ON activity_events (entity_type, entity_id, created_at DESC);
ALTER TABLE activity_events ENABLE ROW LEVEL SECURITY; -- no public policies: operator-only

-- Launches: only launches in play (from a day ago onward) are reported, so a
-- historical re-seed never floods the chat.
CREATE OR REPLACE FUNCTION launch_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moved_min numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.launch_time > now() - interval '1 day' THEN
      INSERT INTO activity_events (kind, severity, entity_type, entity_id, title, details, source, dedupe_key)
      VALUES ('launch.new', 'notice', 'launch', NEW.id::text, coalesce(NEW.name, 'New launch'),
              jsonb_build_object('new_time', NEW.launch_time, 'window_start', NEW.window_start, 'window_end', NEW.window_end,
                                 'status', NEW.outcome, 'mission_type', NEW.mission_type),
              'Launch Library 2', 'launch.new:' || NEW.id)
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
    RETURN NEW;
  END IF;

  IF coalesce(NEW.launch_time, OLD.launch_time) < now() - interval '1 day' THEN
    RETURN NEW;
  END IF;

  IF NEW.launch_time IS DISTINCT FROM OLD.launch_time AND OLD.launch_time IS NOT NULL AND NEW.launch_time IS NOT NULL THEN
    moved_min := round(extract(epoch FROM (NEW.launch_time - OLD.launch_time)) / 60);
    IF abs(moved_min) >= 1 THEN
      INSERT INTO activity_events (kind, severity, entity_type, entity_id, title, details, source, dedupe_key)
      VALUES ('launch.time_changed', CASE WHEN abs(moved_min) >= 1440 THEN 'warning' ELSE 'notice' END,
              'launch', NEW.id::text, coalesce(NEW.name, 'Launch'),
              jsonb_build_object('previous_time', OLD.launch_time, 'new_time', NEW.launch_time, 'moved_minutes', moved_min,
                                 'status', NEW.outcome, 'window_start', NEW.window_start, 'window_end', NEW.window_end),
              'Launch Library 2', 'launch.time:' || NEW.id || ':' || NEW.launch_time)
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
  END IF;

  IF NEW.outcome IS DISTINCT FROM OLD.outcome AND NEW.outcome IS NOT NULL THEN
    INSERT INTO activity_events (kind, severity, entity_type, entity_id, title, details, source, dedupe_key)
    VALUES ('launch.status_changed',
            CASE WHEN NEW.outcome ILIKE '%fail%' THEN 'critical'
                 WHEN NEW.outcome ILIKE ANY (ARRAY['%hold%', '%tbd%', '%tbc%', '%scrub%']) THEN 'warning' ELSE 'notice' END,
            'launch', NEW.id::text, coalesce(NEW.name, 'Launch'),
            jsonb_build_object('previous_status', OLD.outcome, 'new_status', NEW.outcome, 'new_time', NEW.launch_time),
            'Launch Library 2', 'launch.status:' || NEW.id || ':' || NEW.outcome)
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_launch_activity ON launch_events;
CREATE TRIGGER trg_launch_activity AFTER INSERT OR UPDATE OF launch_time, outcome ON launch_events
  FOR EACH ROW EXECUTE FUNCTION launch_activity();

CREATE OR REPLACE FUNCTION migration_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO activity_events (kind, severity, entity_type, entity_id, title, details, source, dedupe_key)
  VALUES ('db.migration', 'notice', 'migration', NEW.filename, 'Database migration applied',
          jsonb_build_object('file', NEW.filename, 'applied_at', NEW.applied_at), 'schema_migrations', 'db.migration:' || NEW.filename)
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_migration_activity ON schema_migrations;
CREATE TRIGGER trg_migration_activity AFTER INSERT ON schema_migrations
  FOR EACH ROW EXECUTE FUNCTION migration_activity();
