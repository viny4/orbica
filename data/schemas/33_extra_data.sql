-- ORBICA — more data: people in space, space stations and dockings, programs,
-- satellite radio transmitters (SatNOGS), the NOAA Kp forecast, and a daily
-- orbit history for the notable satellites (accurate past passes).
--
-- Sizes stay small: ~860 astronauts, 15 stations, ~600 dockings, ~40
-- programs, ~5k transmitters, 3 days of Kp, and one TLE per day for ~80
-- notable satellites (~30k rows / ~7 MB a year). Read by api_* functions;
-- RLS on, so anon reads only through them.

CREATE TABLE IF NOT EXISTS astronauts (
  ll2_id integer PRIMARY KEY, name text NOT NULL, slug text UNIQUE, status text, type text,
  agency_name text, agency_abbrev text, nationality text, date_of_birth date, date_of_death date,
  bio text, image_url text, wiki_url text, in_space boolean NOT NULL DEFAULT false,
  flights_count integer, spacewalks_count integer, time_in_space text, eva_time text,
  first_flight timestamptz, last_flight timestamptz, updated_at timestamptz NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS astronauts_in_space ON astronauts (in_space) WHERE in_space;

CREATE TABLE IF NOT EXISTS space_stations (
  ll2_id integer PRIMARY KEY, name text NOT NULL, status text, type text, orbit text, founded date,
  deorbited date, description text, image_url text, owners text, updated_at timestamptz NOT NULL DEFAULT NOW());

CREATE TABLE IF NOT EXISTS docking_events (
  ll2_id integer PRIMARY KEY, docking timestamptz, departure timestamptz, location text, station text,
  chaser text, updated_at timestamptz NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS docking_events_station ON docking_events (station, docking DESC);

CREATE TABLE IF NOT EXISTS programs (
  ll2_id integer PRIMARY KEY, name text NOT NULL, slug text UNIQUE, type text, description text, image_url text,
  start_date date, end_date date, agencies text, info_url text, wiki_url text, updated_at timestamptz NOT NULL DEFAULT NOW());

CREATE TABLE IF NOT EXISTS satellite_transmitters (
  uuid text PRIMARY KEY, norad_id integer NOT NULL, description text, mode text, downlink_low bigint,
  downlink_high bigint, uplink_low bigint, baud numeric, status text, service text, alive boolean,
  updated_at timestamptz NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS satellite_transmitters_norad ON satellite_transmitters (norad_id);

CREATE TABLE IF NOT EXISTS space_weather_forecast (
  time_tag timestamptz PRIMARY KEY, kp numeric, observed text, noaa_scale text, updated_at timestamptz NOT NULL DEFAULT NOW());

CREATE TABLE IF NOT EXISTS tle_history (
  satellite_id uuid NOT NULL REFERENCES satellites(id) ON DELETE CASCADE, day date NOT NULL,
  tle_line1 text NOT NULL, tle_line2 text NOT NULL, PRIMARY KEY (satellite_id, day));

ALTER TABLE astronauts ENABLE ROW LEVEL SECURITY;
ALTER TABLE space_stations ENABLE ROW LEVEL SECURITY;
ALTER TABLE docking_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE satellite_transmitters ENABLE ROW LEVEL SECURITY;
ALTER TABLE space_weather_forecast ENABLE ROW LEVEL SECURITY;
ALTER TABLE tle_history ENABLE ROW LEVEL SECURITY;

-- Who is in space right now, and where.
CREATE OR REPLACE FUNCTION public.api_people_in_space() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT json_build_object(
    -- living people only (LL2 also flags Laika and the Starman mannequin as "in space")
    'count', (SELECT count(*) FROM astronauts WHERE in_space AND date_of_death IS NULL AND COALESCE(type, '') NOT ILIKE '%non-human%'),
    'people', COALESCE((SELECT json_agg(row_to_json(x) ORDER BY x.agency_name, x.name) FROM (
        SELECT slug, name, image_url, agency_name, agency_abbrev, nationality, flights_count, spacewalks_count, time_in_space, last_flight
          FROM astronauts WHERE in_space AND date_of_death IS NULL AND COALESCE(type, '') NOT ILIKE '%non-human%') x), '[]'::json),
    'stations', COALESCE((SELECT json_agg(row_to_json(x)) FROM (
        SELECT st.name, st.image_url, st.orbit, st.owners,
               (SELECT json_agg(json_build_object('chaser', d.chaser, 'docked', d.docking, 'location', d.location) ORDER BY d.docking)
                  FROM docking_events d WHERE d.station = st.name AND d.docking <= NOW() AND (d.departure IS NULL OR d.departure > NOW())) AS docked
          FROM space_stations st WHERE st.status = 'Active') x), '[]'::json))
$fn$;

CREATE OR REPLACE FUNCTION public.api_astronaut(p1 text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT row_to_json(a) FROM astronauts a WHERE a.slug = p1
$fn$;

CREATE OR REPLACE FUNCTION public.api_programs() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE(json_agg(row_to_json(p) ORDER BY p.start_date DESC NULLS LAST), '[]'::json)
    FROM (SELECT slug, name, type, description, image_url, start_date, end_date, agencies, info_url, wiki_url FROM programs) p
$fn$;

-- Radio transmitters for one satellite (alive first).
CREATE OR REPLACE FUNCTION public.api_satellite_radio(p1 integer) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE(json_agg(row_to_json(t) ORDER BY t.alive DESC NULLS LAST, t.downlink_low), '[]'::json)
    FROM (SELECT description, mode, downlink_low, downlink_high, uplink_low, baud, status, service, alive
            FROM satellite_transmitters WHERE norad_id = p1) t
$fn$;

CREATE OR REPLACE FUNCTION public.api_kp_forecast() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE(json_agg(row_to_json(f) ORDER BY f.time_tag), '[]'::json)
    FROM (SELECT time_tag, kp, observed, noaa_scale FROM space_weather_forecast WHERE time_tag > NOW() - INTERVAL '1 day') f
$fn$;

-- Daily element sets for one satellite (for accurate historical passes).
CREATE OR REPLACE FUNCTION public.api_tle_history(p1 integer, p2 integer) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE(json_agg(json_build_array(h.day, h.tle_line1, h.tle_line2) ORDER BY h.day), '[]'::json)
    FROM tle_history h JOIN satellites s ON s.id = h.satellite_id
   WHERE s.norad_id = p1 AND h.day >= CURRENT_DATE - LEAST(GREATEST(p2, 1), 366)
$fn$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.api_people_in_space(), public.api_astronaut(text), public.api_programs(), public.api_satellite_radio(integer), public.api_kp_forecast(), public.api_tle_history(integer, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.api_people_in_space(), public.api_astronaut(text), public.api_programs(), public.api_satellite_radio(integer), public.api_kp_forecast(), public.api_tle_history(integer, integer) TO anon;
END $$;
NOTIFY pgrst, 'reload schema';
