-- ORBICA — move PostGIS out of the API-exposed `public` schema.
--
-- With PostGIS installed in `public`, its `spatial_ref_sys` table is owned by
-- supabase_admin, has RLS off, and carries Supabase's default anon grants, so
-- the public anon key could insert/update/delete it through PostgREST (verified
-- 2026-11-10 with a DELETE matching no rows: allowed). We can't revoke grants
-- on a table we don't own, so PostGIS moves to the `extensions` schema, which
-- PostgREST does not expose.
--
-- PostGIS is not relocatable (ALTER EXTENSION ... SET SCHEMA is refused), so
-- this drops and reinstalls it. The only dependent object is
-- launch_sites.location; its values are saved as EWKT and restored. Run as one
-- transaction:  psql "$POSTGRES_URL" -1 -v ON_ERROR_STOP=1 -f this_file.sql

CREATE SCHEMA IF NOT EXISTS extensions;

CREATE TEMP TABLE launch_site_locations ON COMMIT DROP AS
SELECT id, ST_AsEWKT(location) AS ewkt
  FROM public.launch_sites
 WHERE location IS NOT NULL;

ALTER TABLE public.launch_sites DROP COLUMN location;
DROP EXTENSION postgis;
CREATE EXTENSION postgis SCHEMA extensions;

ALTER TABLE public.launch_sites ADD COLUMN location extensions.geography(Point, 4326);
UPDATE public.launch_sites l
   SET location = extensions.ST_GeogFromText(t.ewkt)
  FROM launch_site_locations t
 WHERE t.id = l.id;

-- Fail (and roll back) unless every saved location came back.
DO $$
BEGIN
    IF (SELECT count(*) FROM public.launch_sites WHERE location IS NOT NULL)
       <> (SELECT count(*) FROM launch_site_locations) THEN
        RAISE EXCEPTION 'launch_sites.location restore mismatch';
    END IF;
END $$;
