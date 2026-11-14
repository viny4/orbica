-- ORBICA — what actually happened on each flight.
--
-- The recurring sync already fetches launches from Launch Library 2 in
-- mode=detailed, which carries the flight timeline (T-38 min propellant load
-- … liftoff … Max-Q … MECO … stage separation … fairing … landing), each
-- booster with its serial, flight count and landing, mission patches,
-- webcasts and weather. We stored none of it. This adds somewhere to put it;
-- the pipeline fills it on every sync, and a one-off backfill covers history.

ALTER TABLE launch_events
    ADD COLUMN IF NOT EXISTS mission_patch_url   text,
    ADD COLUMN IF NOT EXISTS image_url           text,
    ADD COLUMN IF NOT EXISTS infographic_url     text,
    ADD COLUMN IF NOT EXISTS flightclub_url      text,
    ADD COLUMN IF NOT EXISTS webcasts            jsonb,     -- [{url,title,publisher,live,start}]
    ADD COLUMN IF NOT EXISTS weather_probability smallint,  -- % chance of acceptable weather (upcoming)
    ADD COLUMN IF NOT EXISTS weather_concerns    text,
    ADD COLUMN IF NOT EXISTS pad_lat             double precision,
    ADD COLUMN IF NOT EXISTS pad_lng             double precision;

-- One row per timeline event, relative to liftoff (negative = before T-0).
CREATE TABLE IF NOT EXISTS launch_timeline_events (
    launch_id   uuid NOT NULL REFERENCES launch_events(id) ON DELETE CASCADE,
    seq         smallint NOT NULL,
    t_offset_s  integer NOT NULL,
    abbrev      text NOT NULL,      -- "MECO", "Max-Q", "Stage 1 Landing", …
    description text,
    PRIMARY KEY (launch_id, seq)
);

-- One row per booster / core on the flight, with its recovery.
CREATE TABLE IF NOT EXISTS launch_boosters (
    launch_id            uuid NOT NULL REFERENCES launch_events(id) ON DELETE CASCADE,
    seq                  smallint NOT NULL,
    stage_type           text,      -- Core, Strap-on booster, …
    serial               text,      -- B1049
    booster_flight       smallint,  -- this booster's Nth flight
    booster_total_flights smallint, -- flights to date (as of the sync)
    reused               boolean,
    turnaround_days      integer,
    landing_attempt      boolean,
    landing_success      boolean,
    landing_type         text,      -- ASDS, RTLS, Ocean, …
    landing_type_name    text,      -- Autonomous Spaceport Drone Ship
    landing_location     text,      -- Of Course I Still Love You
    landing_description  text,
    PRIMARY KEY (launch_id, seq)
);

ALTER TABLE launch_timeline_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE launch_boosters ENABLE ROW LEVEL SECURITY;

-- The launch page's RPC now carries the timeline and boosters too.
CREATE OR REPLACE FUNCTION public.api_get_launch(p1 uuid) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT COALESCE((SELECT row_to_json(t)
		FROM (
			SELECT le.*,
			       row_to_json(rv) AS rocket,
			       row_to_json(a)  AS agency,
			       row_to_json(ls) AS launch_site,
			       COALESCE((
			         SELECT json_agg(json_build_object('id', s.id, 'slug', s.slug, 'name', s.name,
			           'norad_id', s.norad_id, 'purpose', s.purpose, 'constellation', s.constellation,
			           'orbit_type', s.orbit_type) ORDER BY s.name)
			         FROM satellites s WHERE s.launch_event_id = le.id
			       ), '[]') AS payloads,
			       COALESCE((
			         SELECT json_agg(json_build_object('t', e.t_offset_s, 'abbrev', e.abbrev,
			           'description', e.description) ORDER BY e.t_offset_s, e.seq)
			         FROM launch_timeline_events e WHERE e.launch_id = le.id
			       ), '[]') AS timeline,
			       COALESCE((
			         SELECT json_agg(row_to_json(b) ORDER BY b.seq)
			         FROM (SELECT seq, stage_type, serial, booster_flight, booster_total_flights, reused,
			                      turnaround_days, landing_attempt, landing_success, landing_type,
			                      landing_type_name, landing_location, landing_description
			                 FROM launch_boosters WHERE launch_id = le.id) b
			       ), '[]') AS boosters
			FROM launch_events le
			LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
			LEFT JOIN agencies a ON a.id = le.agency_id
			LEFT JOIN launch_sites ls ON ls.id = le.launch_site_id
			WHERE le.id = $1
		) t), null::json)
$fn$;

NOTIFY pgrst, 'reload schema';
