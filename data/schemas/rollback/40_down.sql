-- Rollback for 40_update_audit.sql (run by hand; migrate.go ignores this folder).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['launch_events','satellites','agencies','rocket_vehicles','launch_sites',
                           'astronauts','space_stations','satellite_transmitters','tle_snapshots'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS zz_stamp_update ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON %I
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
    EXECUTE format('ALTER TABLE %I DROP COLUMN IF EXISTS updated_by, DROP COLUMN IF EXISTS updated_source,
      DROP COLUMN IF EXISTS updated_source_url, DROP COLUMN IF EXISTS updated_run_url', t);
  END LOOP;
END $$;
DROP FUNCTION IF EXISTS stamp_update();
