package handlers

import (
	"regexp"

	"github.com/gofiber/fiber/v2"
)

var uuidRe = regexp.MustCompile(`(?i)` + uuidPattern)

// GetLaunch returns a single launch with rocket, agency and site joined.
func (h *Handlers) GetLaunch(c *fiber.Ctx) error {
	id := c.Params("id")
	// Launch ids are UUIDs; anything else can't exist (and used to surface as
	// a 500 with the raw Postgres cast error in the body).
	if !uuidRe.MatchString(id) {
		return fail(c, fiber.StatusNotFound, "not found")
	}
	return h.queryObject(c, `
        SELECT row_to_json(t)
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
                   ), '[]') AS payloads
            FROM launch_events le
            LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
            LEFT JOIN agencies a ON a.id = le.agency_id
            LEFT JOIN launch_sites ls ON ls.id = le.launch_site_id
            WHERE le.id = $1
        ) t`, id)
}

// UpcomingLaunches returns the next scheduled launches (for countdowns).
func (h *Handlers) UpcomingLaunches(c *fiber.Ctx) error {
	limit := clampInt(c.QueryInt("limit", 24), 1, 100)
	return h.queryJSON(c, "[]", `
        SELECT json_agg(row_to_json(l))
        FROM (
            SELECT le.id, le.name, le.mission_name, le.mission_description, le.launch_time,
                   le.outcome, le.mission_type,
                   rv.slug AS rocket_slug, rv.name AS rocket_name,
                   a.slug AS agency_slug, a.name AS agency_name,
                   ls.name AS site_name
            FROM launch_events le
            LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
            LEFT JOIN agencies a ON a.id = le.agency_id
            LEFT JOIN launch_sites ls ON ls.id = le.launch_site_id
            WHERE le.launch_time > NOW()
            ORDER BY le.launch_time ASC
            LIMIT $1
        ) l`, limit)
}

// Failures returns launches where the outcome was not a success.
func (h *Handlers) Failures(c *fiber.Ctx) error {
	limit := clampInt(c.QueryInt("limit", 100), 1, 1000)
	offset := clampInt(c.QueryInt("offset", 0), 0, 100000)
	return h.queryJSON(c, "[]", `
        SELECT json_agg(row_to_json(l))
        FROM (
            SELECT le.id, le.name, le.mission_name, le.mission_description, le.launch_time, le.launch_year,
                   le.outcome, le.mission_type,
                   rv.slug AS rocket_slug, rv.name AS rocket_name,
                   a.slug AS agency_slug, a.name AS agency_name,
                   ls.name AS site_name
            FROM launch_events le
            LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
            LEFT JOIN agencies a ON a.id = le.agency_id
            LEFT JOIN launch_sites ls ON ls.id = le.launch_site_id
            -- Outcomes are stored lowercase; the old ILIKE 'Partial Failure%' never
            -- matched 'partial_failure', silently dropping every partial failure.
            WHERE le.outcome IN ('failure', 'partial_failure')
            ORDER BY le.launch_time DESC
            LIMIT $1 OFFSET $2
        ) l`, limit, offset)
}

// OnThisDay returns launches across all years matching ?date=MM-DD.
func (h *Handlers) OnThisDay(c *fiber.Ctx) error {
	date := c.Query("date") // expected MM-DD
	if len(date) != 5 || date[2] != '-' {
		return fail(c, fiber.StatusBadRequest, "date must be MM-DD")
	}
	return h.queryJSON(c, "[]", `
        SELECT json_agg(row_to_json(l) ORDER BY l.launch_time DESC)
        FROM (
            SELECT le.id, le.name, le.mission_name, le.launch_time, le.launch_year,
                   le.outcome, rv.name AS rocket_name, a.name AS agency_name
            FROM launch_events le
            LEFT JOIN rocket_vehicles rv ON rv.id = le.rocket_id
            LEFT JOIN agencies a ON a.id = le.agency_id
            WHERE to_char(le.launch_time, 'MM-DD') = $1
        ) l`, date)
}

// Constellation returns all satellites in a named constellation (e.g. Starlink).
func (h *Handlers) Constellation(c *fiber.Ctx) error {
	name := c.Params("name")
	return h.queryJSON(c, "[]", `
        SELECT json_agg(row_to_json(s) ORDER BY s.launch_date)
        FROM (
            SELECT id, slug, name, norad_id, orbit_type, status, launch_date,
                   altitude_periapsis_km, altitude_apoapsis_km, inclination_deg
            FROM satellites
            WHERE constellation ILIKE $1
        ) s`, name)
}

// ListConstellations returns a list of all constellations and their satellite counts.
func (h *Handlers) ListConstellations(c *fiber.Ctx) error {
	return h.queryJSON(c, "[]", `
        SELECT json_agg(row_to_json(t))
        FROM (
            SELECT constellation AS name, COUNT(*) AS count
            FROM satellites
            WHERE constellation IS NOT NULL AND constellation != ''
            GROUP BY constellation
            ORDER BY count DESC
        ) t`)
}

// Search runs a simple cross-entity ILIKE search. Phase 2 swaps this for
// Elasticsearch; the route contract stays the same.
func (h *Handlers) Search(c *fiber.Ctx) error {
	q := c.Query("q")
	if len(q) < 2 {
		return fail(c, fiber.StatusBadRequest, "q must be at least 2 chars")
	}
	// Same query as the api_search RPC (data/schemas/15_api_rpc.sql) — keep the
	// two in sync. Matches names, COSPAR IDs and descriptions (so nicknames like
	// "Mangalyaan" resolve), plus a bare NORAD number ("44266"), names with
	// spaces/hyphens swapped ("starlink 54") and multi-word queries where every
	// word hits a name, operator, constellation, COSPAR or NORAD.
	return h.queryJSON(c, "[]", `
  WITH q AS (
    SELECT btrim($1) AS raw,
           lower(regexp_replace(btrim($1), '[\s_-]+', '', 'g')) AS squashed,
           ARRAY(SELECT t FROM regexp_split_to_table(lower(btrim($1)), '\s+') t WHERE t <> '') AS tokens
  ), n AS (
    -- A query that is only a number is a NORAD catalogue ID. Inside a phrase
    -- ("starlink 54") a number is just another word.
    SELECT CASE WHEN (SELECT raw FROM q) ~ '^\d{1,9}$' THEN (SELECT raw FROM q)::int END AS norad
  )
  SELECT COALESCE((SELECT json_agg(json_build_object('kind', kind, 'slug', slug, 'name', name))
		FROM (
			SELECT kind, slug, name, rank FROM (
				SELECT 'rocket' AS kind, slug, name,
				       CASE WHEN name ILIKE q.raw||'%' THEN -1 ELSE 0 END AS rank
				  FROM rocket_vehicles, q WHERE name ILIKE '%'||q.raw||'%'
				UNION ALL
				SELECT 'agency' AS kind, slug, name,
				       CASE WHEN name ILIKE q.raw||'%' THEN -1 ELSE 0 END AS rank
				  FROM agencies, q WHERE name ILIKE '%'||q.raw||'%'
				UNION ALL
				SELECT 'satellite' AS kind, s.slug, s.name,
				       CASE WHEN s.norad_id = n.norad                   THEN -2
				            WHEN s.name ILIKE q.raw||'%'                THEN -1
				            WHEN s.name ILIKE '%'||q.raw||'%'           THEN 0
				            WHEN lower(regexp_replace(s.name, '[\s_-]+', '', 'g')) LIKE '%'||q.squashed||'%'
				              OR s.cospar_id ILIKE '%'||q.raw||'%'      THEN 1
				            WHEN cardinality(q.tokens) > 1
				              AND s.description IS NOT NULL
				              AND s.description ILIKE '%'||q.raw||'%'   THEN 3
				            WHEN cardinality(q.tokens) > 1              THEN 2
				            ELSE 3 END AS rank
				  FROM satellites s, q, n
				  WHERE s.name ILIKE '%'||q.raw||'%'
				     OR s.cospar_id ILIKE '%'||q.raw||'%'
				     OR (s.description IS NOT NULL AND s.description ILIKE '%'||q.raw||'%')
				     OR s.norad_id = n.norad
				     -- Spaces, hyphens and underscores are interchangeable:
				     -- "starlink 54" finds STARLINK-54.
				     OR (length(q.squashed) >= 2
				         AND lower(regexp_replace(s.name, '[\s_-]+', '', 'g')) LIKE '%'||q.squashed||'%')
				     -- Several words: each must hit a name, operator,
				     -- constellation, COSPAR or NORAD ("spacex starlink 54").
				     OR (cardinality(q.tokens) > 1 AND NOT EXISTS (
				           SELECT 1 FROM unnest(q.tokens) t
				            -- COALESCE: a NULL operator/constellation is a miss,
				            -- not an unknown that NOT EXISTS would count as a hit.
				            WHERE NOT COALESCE(s.name ILIKE '%'||t||'%'
				                    OR s.operator_name ILIKE '%'||t||'%'
				                    OR s.constellation ILIKE '%'||t||'%'
				                    OR s.cospar_id ILIKE '%'||t||'%'
				                    OR s.norad_id::text = t, false)))
			) u
			-- Within a rank, shorter names first: the closest match to what was
			-- typed ("starlink 54" -> STARLINK-54 before STARLINK-1054).
			ORDER BY rank, length(name), name
			LIMIT 50
		) ranked), '[]'::json)
`, q)
}

// StatsOverview returns headline totals for the landing page.
func (h *Handlers) StatsOverview(c *fiber.Ctx) error {
	return h.queryObject(c, `
        SELECT row_to_json(t)
        FROM (
            SELECT
                (SELECT count(*) FROM satellites)       AS satellites,
                (SELECT count(*) FROM rocket_vehicles)  AS rockets,
                (SELECT count(*) FROM agencies)         AS agencies,
                (SELECT count(*) FROM launch_events)    AS launches,
                (SELECT count(*) FROM launch_sites)     AS launch_sites,
                (SELECT count(DISTINCT launch_year) FROM launch_events WHERE launch_year IS NOT NULL) AS years
        ) t`)
}

// Leaderboard returns launch counts grouped by ?by=country|agency|decade.
func (h *Handlers) Leaderboard(c *fiber.Ctx) error {
	by := c.Query("by", "agency")
	var sql string
	switch by {
	case "country":
		sql = `SELECT json_agg(row_to_json(r))
            FROM (
                SELECT a.country_code AS key, COUNT(le.id) AS launches
                FROM launch_events le JOIN agencies a ON a.id = le.agency_id
                GROUP BY a.country_code ORDER BY launches DESC
            ) r`
	case "decade":
		sql = `SELECT json_agg(row_to_json(r))
            FROM (
                SELECT (launch_year/10*10) AS key, COUNT(*) AS launches
                FROM launch_events WHERE launch_year IS NOT NULL
                GROUP BY 1 ORDER BY 1
            ) r`
	case "agency":
		sql = `SELECT json_agg(row_to_json(r))
            FROM (
                SELECT a.name AS key, a.total_launches AS launches
                FROM agencies a ORDER BY a.total_launches DESC LIMIT 50
            ) r`
	default:
		return fail(c, fiber.StatusBadRequest, "by must be country|agency|decade")
	}
	return h.queryJSON(c, "[]", sql)
}

// ListSyncLogs returns recent database synchronization audit logs.
func (h *Handlers) ListSyncLogs(c *fiber.Ctx) error {
	limit := clampInt(c.QueryInt("limit", 50), 1, 200)
	offset := clampInt(c.QueryInt("offset", 0), 0, 1000000)
	query := c.Query("query", "")
	status := c.Query("status", "all")

	sql := `
        WITH filtered AS (
            SELECT id, timestamp, job_name, status, records_added, records_updated, details
            FROM sync_logs
            WHERE ($3::text = '' OR job_name ILIKE '%' || $3 || '%' OR details::text ILIKE '%' || $3 || '%')
              AND ($4::text = 'all' OR status = $4)
        ),
        counted AS (
            SELECT count(*) AS total FROM filtered
        ),
        paginated AS (
            SELECT * FROM filtered
            ORDER BY timestamp DESC
            LIMIT $1 OFFSET $2
        )
        SELECT json_build_object(
            'total', (SELECT total FROM counted),
            'data', COALESCE((SELECT json_agg(row_to_json(p)) FROM paginated p), '[]'::json)
        )
    `
	return h.queryJSON(c, `{"total": 0, "data": []}`, sql, limit, offset, query, status)
}

// SyncStatus is the public freshness signal ("data refreshed 2h ago"): when the
// last pipeline run happened, how it ended, and the last fully clean run. No
// per-job details — those stay in the sync log.
func (h *Handlers) SyncStatus(c *fiber.Ctx) error {
	return h.queryObject(c, `
        SELECT json_build_object(
            'last_run_at',     (SELECT timestamp FROM sync_logs WHERE job_name = 'refresh-run' ORDER BY timestamp DESC LIMIT 1),
            'last_run_status', (SELECT status    FROM sync_logs WHERE job_name = 'refresh-run' ORDER BY timestamp DESC LIMIT 1),
            'last_success_at', (SELECT timestamp FROM sync_logs WHERE job_name = 'refresh-run' AND status = 'success' ORDER BY timestamp DESC LIMIT 1)
        )`)
}
