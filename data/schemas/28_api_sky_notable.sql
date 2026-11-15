-- ORBICA — the "notable" satellites Your Sky predicts passes for.
--
-- Passes can't be predicted in the browser for all ~16,000 tracked objects,
-- so Your Sky predicts them for a curated set (stations, Hubble, the Earth-
-- observation catalogue) plus the largest objects in low orbit by radar
-- cross-section: big objects are the ones bright enough to notice. Modules
-- docked to the ISS / Tiangong share the station's orbit, so only the station
-- itself is kept. Anything else can still be clicked on the map, which
-- predicts that object's passes on demand.

CREATE OR REPLACE FUNCTION public.api_sky_notable() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE((SELECT json_agg(row_to_json(n) ORDER BY n.rcs_m2 DESC) FROM (
    SELECT s.norad_id AS norad, s.name, s.slug, s.rcs_m2::float AS rcs_m2
      FROM satellites s
     WHERE s.rcs_m2 IS NOT NULL
       AND s.altitude_periapsis_km < 1200
       AND s.reentry_date IS NULL
       AND (s.norad_id IN (25544, 48274)
            OR NOT (s.name ILIKE 'ISS (%' OR s.name ILIKE 'CSS (%'
                    OR s.name IN ('POISK', 'PIRS', 'NAUKA', 'RASSVET', 'PRICHAL', 'TIANHE', 'WENTIAN', 'MENGTIAN')))
       AND EXISTS (SELECT 1 FROM tle_snapshots t
                    WHERE t.satellite_id = s.id AND t.captured_at > NOW() - INTERVAL '3 days')
     ORDER BY s.rcs_m2 DESC
     LIMIT 40) n), '[]'::json)
$fn$;

REVOKE ALL ON FUNCTION public.api_sky_notable() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.api_sky_notable() TO anon;

NOTIFY pgrst, 'reload schema';
