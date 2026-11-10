-- ORBICA — extensions
-- Enable everything the schema relies on. Order matters: extensions first.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";      -- gen_random_uuid()
-- PostGIS lives in `extensions`, not `public`: its spatial_ref_sys table can't
-- be locked down by us on Supabase, and PostgREST exposes `public` to the anon
-- key (see 19_postgis_to_extensions.sql).
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis SCHEMA extensions;  -- GEOGRAPHY/GEOMETRY
-- CREATE EXTENSION IF NOT EXISTS timescaledb;     -- hypertables for TLE time-series (Disabled for Neon/Supabase compatibility)
