-- Who/what last changed each row, and where the data came from.
--
--   updated_at          when the row last really changed
--   updated_by          the pipeline step that wrote it (e.g. "sync:launches"),
--                       or "manual:<db user>" for hand edits
--   updated_source      the upstream source (Launch Library 2, CelesTrak, ...)
--   updated_source_url  the exact API URL for this one record at that source
--   updated_run_url     the GitHub Actions run that made the change
--
-- The pipeline sets orbica.updated_by / orbica.source / orbica.run_url on its
-- connection (services/pipeline/src/db/pool.py); this trigger stamps every
-- insert/update. A rewrite that changes nothing keeps the old stamps, so the
-- columns show the last real change, not the last sync that touched the row.
-- Rollback: data/schemas/rollback/40_down.sql

SET client_min_messages = warning;

CREATE OR REPLACE FUNCTION stamp_update() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  stamp CONSTANT text[] := ARRAY['updated_at','updated_by','updated_source','updated_source_url','updated_run_url'];
  r     jsonb;
  src   text := nullif(current_setting('orbica.source', true), '');
  norad text;
  url   text;
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - stamp) = (to_jsonb(OLD) - stamp) THEN
    NEW.updated_at := OLD.updated_at;
    NEW.updated_by := OLD.updated_by;
    NEW.updated_source := OLD.updated_source;
    NEW.updated_source_url := OLD.updated_source_url;
    NEW.updated_run_url := OLD.updated_run_url;
    RETURN NEW;
  END IF;

  r := to_jsonb(NEW);
  norad := coalesce(r->>'norad_id', CASE WHEN TG_TABLE_NAME = 'tle_snapshots'
    THEN (SELECT s.norad_id::text FROM satellites s WHERE s.id = (r->>'satellite_id')::uuid) END);

  url := CASE src
    WHEN 'Launch Library 2' THEN 'https://ll.thespacedevs.com/2.3.0/' || CASE TG_TABLE_NAME
      WHEN 'launch_events'   THEN 'launches/' || (r->>'ll2_uuid')
      WHEN 'agencies'        THEN 'agencies/' || (r->>'ll2_id')
      WHEN 'rocket_vehicles' THEN 'launcher_configurations/' || (r->>'ll2_id')
      WHEN 'launch_sites'    THEN 'pads/' || (r->>'ll2_id')
      WHEN 'astronauts'      THEN 'astronauts/' || (r->>'ll2_id')
      WHEN 'space_stations'  THEN 'space_stations/' || (r->>'ll2_id')
    END || '/'
    WHEN 'CelesTrak'        THEN 'https://celestrak.org/NORAD/elements/gp.php?CATNR=' || norad || '&FORMAT=json'
    WHEN 'CelesTrak SATCAT' THEN 'https://celestrak.org/satcat/records.php?CATNR=' || norad || '&FORMAT=json'
    WHEN 'Space-Track'      THEN 'https://www.space-track.org/basicspacedata/query/class/gp/NORAD_CAT_ID/' || norad || '/format/json'
    WHEN 'SatNOGS'          THEN 'https://db.satnogs.org/api/transmitters/?satellite__norad_cat_id=' || norad || '&format=json'
    WHEN 'Wikidata'         THEN NULL
  END;

  NEW.updated_at := now();
  NEW.updated_by := coalesce(nullif(current_setting('orbica.updated_by', true), ''), 'manual:' || session_user);
  NEW.updated_source := coalesce(src, CASE WHEN current_setting('orbica.updated_by', true) > '' THEN 'Orbica (derived)' ELSE 'manual' END);
  NEW.updated_source_url := url;
  NEW.updated_run_url := nullif(current_setting('orbica.run_url', true), '');
  RETURN NEW;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['launch_events','satellites','agencies','rocket_vehicles','launch_sites',
                           'astronauts','space_stations','satellite_transmitters','tle_snapshots'] LOOP
    EXECUTE format('ALTER TABLE %I
      ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now(),
      ADD COLUMN IF NOT EXISTS updated_by text,
      ADD COLUMN IF NOT EXISTS updated_source text,
      ADD COLUMN IF NOT EXISTS updated_source_url text,
      ADD COLUMN IF NOT EXISTS updated_run_url text', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON %I', t, t);
    EXECUTE format('DROP TRIGGER IF EXISTS zz_stamp_update ON %I', t);
    -- "zz_" so it runs after the table's other BEFORE triggers
    EXECUTE format('CREATE TRIGGER zz_stamp_update BEFORE INSERT OR UPDATE ON %I
      FOR EACH ROW EXECUTE FUNCTION stamp_update()', t);
  END LOOP;
END $$;
