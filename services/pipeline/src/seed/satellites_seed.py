"""Satellite + TLE seed: CelesTrak → Postgres.

Upserts a satellites row per NORAD object and appends a TLE snapshot to the
TimescaleDB hypertable. Run after the historical (launch) seed so satellites can
later be linked to launch_events.

Run:  python -m src.seed.satellites_seed [group]   (default group: active)
"""
from __future__ import annotations

import logging
import sys
from datetime import datetime, timezone

from src.clients.celestrak import CelesTrakClient, TLE
from src.db.pool import cursor, upsert

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("seed.sat")

# A satellite whose newest TLE is older than this has left every feed (or has
# elements too old for SGP4 to place it anywhere near reality): drop its orbit.
# If a feed still lists it, the next sync stores it again with a fresh timestamp.
RETIRE_AFTER_DAYS = 30

# CelesTrak groups → our constellation labels (others left null).
CONSTELLATION = {
    "starlink": "Starlink",
    "gps-ops": "GPS",
    "galileo": "Galileo",
    "oneweb": "OneWeb",
    "glo-ops": "GLONASS",
    "iridium-NEXT": "Iridium",
    "globalstar": "Globalstar",
    "orbcomm": "OrbComm",
    "beidou": "Beidou",
    "kuiper": "Kuiper",
}


def seed_group(group: str = "active") -> tuple[int, int, dict]:
    constellation = CONSTELLATION.get(group)
    captured = datetime.now(timezone.utc)
    
    with CelesTrakClient() as client:
        tles = list(client.group(group))
        
    log.info("fetched %d TLEs for group %s. Bulk upserting satellites...", len(tles), group)
    
    if not tles:
        return 0, 0, {"added_items": [], "updated_items": [], "tle_snapshots_added": 0, "total_fetched": 0}
        
    sat_rows = [
        (tle.name, tle.norad_id, constellation, "active")
        for tle in tles
    ]
    
    with cursor() as cur:
        norad_ids = [tle.norad_id for tle in tles]
        cur.execute(
            "SELECT norad_id FROM satellites WHERE norad_id = ANY(%s)",
            [norad_ids]
        )
        existing = {row["norad_id"] for row in cur.fetchall()}
        
        added_names = [tle.name for tle in tles if tle.norad_id not in existing]
        updated_names = [tle.name for tle in tles if tle.norad_id in existing]
        
        cur.executemany(
            """
            INSERT INTO satellites (name, norad_id, constellation, status)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (norad_id) DO UPDATE SET
              name = EXCLUDED.name,
              constellation = COALESCE(EXCLUDED.constellation, satellites.constellation),
              status = EXCLUDED.status
            -- Skip unchanged rows: rewriting all ~16k every sync burned Supabase Disk IO.
            WHERE (satellites.name, satellites.constellation, satellites.status)
                  IS DISTINCT FROM (EXCLUDED.name, COALESCE(EXCLUDED.constellation, satellites.constellation), EXCLUDED.status)
            """,
            sat_rows
        )
        
        cur.execute(
            "SELECT id, norad_id FROM satellites WHERE norad_id = ANY(%s)",
            [norad_ids]
        )
        id_map = {row["norad_id"]: str(row["id"]) for row in cur.fetchall()}
        
        # Only store an element set we don't already have for that satellite.
        # Line 1 carries the epoch, so an unchanged TLE has an identical line 1.
        # This makes re-runs idempotent and stops the "active" and constellation
        # groups (which overlap — every Starlink is in both) from writing the
        # same TLE twice per run.
        tle_rows = [
            (sat_id, captured, tle.line1, tle.line2, "celestrak", sat_id, tle.line1)
            for tle in tles
            if (sat_id := id_map.get(tle.norad_id))
        ]
        cur.executemany(
            """
            INSERT INTO tle_snapshots (satellite_id, captured_at, tle_line1, tle_line2, source)
            SELECT %s, %s, %s, %s, %s
            WHERE NOT EXISTS (
                SELECT 1 FROM tle_snapshots t WHERE t.satellite_id = %s AND t.tle_line1 = %s
            )
            """,
            tle_rows
        )
        new_snapshots = max(cur.rowcount, 0)
        log.info("TLE snapshots: %d new, %d unchanged", new_snapshots, len(tle_rows) - new_snapshots)
        
    log.info("group %s: %d satellites + TLEs upserted", group, len(tles))
    return len(added_names), len(updated_names), {
        "added_items": added_names,
        "updated_items": updated_names,
        "tle_snapshots_added": new_snapshots,
        "tle_unchanged": len(tle_rows) - new_snapshots,
        "total_fetched": len(tles)
    }


def _upsert_satellite(tle: TLE, constellation: str | None) -> str:
    row = {
        "name": tle.name,
        "norad_id": tle.norad_id,
        "constellation": constellation,
        "status": "active",
    }
    sat_id = upsert(
        "satellites", row, conflict="norad_id",
        update_cols=["name", "constellation", "status"],
    )
    if sat_id:
        return sat_id
    # upsert helper returns None only on no-RETURNING path; fetch explicitly.
    with cursor() as cur:
        cur.execute("SELECT id FROM satellites WHERE norad_id = %s", [tle.norad_id])
        return str(cur.fetchone()["id"])


def _insert_tle(sat_id: str, tle: TLE, captured: datetime) -> None:
    with cursor() as cur:
        cur.execute(
            "INSERT INTO tle_snapshots (satellite_id, captured_at, tle_line1, tle_line2, source) "
            "VALUES (%s, %s, %s, %s, %s)",
            [sat_id, captured, tle.line1, tle.line2, "celestrak"],
        )


def link_satellites_to_launches() -> int:
    """Best-effort link satellites.launch_event_id via COSPAR ↔ launch date.

    CelesTrak TLE format doesn't carry COSPAR, so this matches on launch_year
    where a satellite has a populated launch_date but no launch_event yet.
    Refined linking happens once GP-JSON (with OBJECT_ID) ingestion is added.
    """
    with cursor() as cur:
        cur.execute(
            """
            UPDATE satellites s
            SET launch_event_id = le.id
            FROM launch_events le
            WHERE s.launch_event_id IS NULL
              AND s.launch_date IS NOT NULL
              AND le.launch_time::date = s.launch_date
            """
        )
        return cur.rowcount


# Published per-satellite spec by constellation — operator, a typical mass (kg)
# and approximate bus dimensions. Used to fill rows the catalogue (CelesTrak)
# can't, so the ever-growing Starlink/OneWeb fleets stay populated on every sync.
_CONSTELLATION_SPECS = {
    "Starlink": ("SpaceX", 295, "~2.8 × 1.4 m bus"),
    "OneWeb": ("OneWeb", 150, "~1.0 × 1.0 × 1.3 m"),
    "Iridium": ("Iridium Communications", 860, "~3.1 × 2.4 × 1.5 m"),
    "Globalstar": ("Globalstar", 700, "~1.9 × 1.8 m"),
    "GPS": ("U.S. Space Force", 2000, "~2.5 × 2.0 × 2.0 m"),
    "Galileo": ("European Union (EUSPA)", 700, "~2.7 × 1.2 × 1.1 m"),
    "Beidou": ("China (CNSA)", 1000, "~2.2 × 1.8 × 1.5 m"),
    "OrbComm": ("ORBCOMM", 172, "~1.1 m hexagonal"),
    "Kuiper": ("Amazon (Project Kuiper)", 500, "~3.0 m class"),
}


def derive_constellation_specs() -> int:
    """Fill operator_name + mass + dimensions for constellation members the
    catalogue omits. Only touches NULLs, so curated/UCS values always win.
    Idempotent."""
    total = 0
    with cursor() as cur:
        for name, (operator, mass, dims) in _CONSTELLATION_SPECS.items():
            cur.execute(
                """
                UPDATE satellites SET
                  operator_name = COALESCE(NULLIF(operator_name, ''), %s),
                  mass_kg       = COALESCE(mass_kg, %s),
                  dimensions    = COALESCE(NULLIF(dimensions, ''), %s)
                WHERE constellation = %s
                  AND (operator_name IS NULL OR operator_name = ''
                       OR mass_kg IS NULL OR dimensions IS NULL OR dimensions = '')
                """,
                (operator, mass, dims, name),
            )
            total += cur.rowcount
    return total


def fill_missing_slugs() -> int:
    """Give every satellite that lacks one a URL slug.

    Slugs come from data/schemas/06_slugs.sql, which ran once: every object
    added since (new launches, NORAD numbers past 99999) had none, so it had no
    detail page and the live tracker couldn't follow it. Same rule here: the
    lower-cased name with other characters folded into hyphens. A slug that's
    already taken gets the NORAD number appended, which keeps it unique.
    """
    with cursor() as cur:
        cur.execute(
            """
            WITH b AS (
              SELECT id, norad_id,
                     COALESCE(NULLIF(trim(BOTH '-' FROM lower(regexp_replace(COALESCE(name, ''), '[^a-zA-Z0-9]+', '-', 'g'))), ''), 'object') AS base
              FROM satellites
              WHERE slug IS NULL
            ), c AS (
              SELECT id,
                     CASE WHEN ROW_NUMBER() OVER (PARTITION BY base ORDER BY norad_id NULLS LAST, id) = 1
                               AND NOT EXISTS (SELECT 1 FROM satellites s WHERE s.slug = b.base)
                          THEN base
                          ELSE base || '-' || COALESCE(norad_id::text, left(id::text, 8))
                     END AS slug
              FROM b
            )
            UPDATE satellites t SET slug = c.slug
            FROM c
            WHERE t.id = c.id
              AND NOT EXISTS (SELECT 1 FROM satellites s WHERE s.slug = c.slug)
              -- two new rows can't claim the same slug in one statement
              AND c.slug IN (SELECT slug FROM c GROUP BY slug HAVING count(*) = 1)
            """
        )
        filled = cur.rowcount
    if filled:
        log.info("gave %d satellites a slug", filled)
    return filled


def fill_missing_tles(stale_days: int = 7) -> tuple[int, int, dict]:
    """In-orbit objects the CelesTrak groups don't cover (dead satellites, old
    payloads) had no orbit data, or only an old one. Fetch their newest element
    set from Space-Track in bulk; objects Space-Track says re-entered become
    'decayed'. Skips quietly without Space-Track credentials."""
    from src.clients.spacetrack import SpaceTrackClient
    from src.config import settings

    from src.seed.extras import NOTABLE_NORADS

    if not settings.space_track_user or not settings.space_track_pass:
        return 0, 0, {"skipped": "no Space-Track credentials"}
    with cursor() as cur:
        # Notable satellites (Your Sky, audit references) can leave CelesTrak's
        # 'active' group when retired (Terra, late 2026) yet stay in use: refresh
        # them every run instead of letting them drift for a week.
        cur.execute(
            """SELECT s.id, s.norad_id FROM satellites s
                WHERE s.status = 'active' AND s.norad_id IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM tle_snapshots t WHERE t.satellite_id = s.id
                                  AND t.captured_at > now() - CASE WHEN s.norad_id = ANY(%s)
                                      THEN interval '12 hours' ELSE make_interval(days => %s) END)""",
            [NOTABLE_NORADS, stale_days],
        )
        todo = {r["norad_id"]: str(r["id"]) for r in cur.fetchall()}
    if not todo:
        return 0, 0, {"stale": 0}
    with SpaceTrackClient() as st:
        rows = st.gp(sorted(todo))
        # GP only holds objects still in orbit: ask SATCAT about the rest
        seen = {int(r["NORAD_CAT_ID"]) for r in rows if str(r.get("NORAD_CAT_ID", "")).isdigit()}
        missing = sorted(set(todo) - seen)
        cat = st.satcat_for(missing) if missing else []

    captured = datetime.now(timezone.utc)
    tle_rows, decayed = [], []
    for r in rows:
        try:
            sat_id = todo.get(int(r.get("NORAD_CAT_ID")))
        except (TypeError, ValueError):
            continue
        if not sat_id:
            continue
        if r.get("DECAY_DATE"):
            decayed.append((r["DECAY_DATE"][:10], sat_id))
        elif r.get("TLE_LINE1") and r.get("TLE_LINE2"):
            tle_rows.append((sat_id, captured, r["TLE_LINE1"], r["TLE_LINE2"], "space-track", sat_id, r["TLE_LINE1"]))
    cat_ids = set()
    for r in cat:
        try:
            sat_id = todo.get(int(r.get("NORAD_CAT_ID")))
        except (TypeError, ValueError):
            continue
        cat_ids.add(int(r["NORAD_CAT_ID"]))
        if sat_id and r.get("DECAY"):
            decayed.append((r["DECAY"][:10], sat_id))
    unknown = [n for n in missing if n not in cat_ids]
    if unknown:
        log.info("not in Space-Track at all (sample): %s", unknown[:25])
    with cursor() as cur:
        cur.executemany(
            """INSERT INTO tle_snapshots (satellite_id, captured_at, tle_line1, tle_line2, source)
               SELECT %s, %s, %s, %s, %s
               WHERE NOT EXISTS (SELECT 1 FROM tle_snapshots t WHERE t.satellite_id = %s AND t.tle_line1 = %s)""",
            tle_rows,
        )
        # Space-Track often has nothing newer than the set we already hold (dead
        # objects are re-observed rarely). Mark that set as just confirmed, so it
        # isn't reported as stale and re-fetched every run.
        cur.executemany(
            "UPDATE tle_snapshots SET captured_at = %s WHERE satellite_id = %s AND tle_line1 = %s AND captured_at < %s",
            [(captured, r[0], r[2], captured) for r in tle_rows],
        )
        cur.executemany(
            "UPDATE satellites SET status = 'decayed', reentry_date = COALESCE(reentry_date, %s::date) WHERE id = %s",
            decayed,
        )
    log.info("missing TLEs: %d stale, %d element sets stored, %d marked decayed, %d unknown to Space-Track",
             len(todo), len(tle_rows), len(decayed), len(todo) - len(tle_rows) - len(decayed))
    return 0, len(tle_rows) + len(decayed), {"stale": len(todo), "tles": len(tle_rows), "decayed": len(decayed)}


def prune_tle_snapshots(days: int = 1) -> int:
    """Drop TLE snapshots older than `days`, but always keep each satellite's
    newest snapshot — otherwise a satellite that stopped appearing in the
    CelesTrak feed would lose its TLE entirely and drop out of the live tracker.

    Must run on every sync: the API only ever reads the latest TLE per satellite,
    so without this the table grows unbounded (it hit 1.5M rows / 377 MB once).
    """
    with cursor() as cur:
        cur.execute(
            """
            DELETE FROM tle_snapshots t
            WHERE t.captured_at < NOW() - (%s || ' days')::interval
              AND t.captured_at < (
                    SELECT MAX(t2.captured_at) FROM tle_snapshots t2
                    WHERE t2.satellite_id = t.satellite_id
                  )
            """,
            (days,),
        )
        deleted = cur.rowcount
        # Retire orbits that no longer describe anything: re-entered objects, and
        # ones absent from every feed for a month (a feed outage lasts hours, not
        # weeks). Otherwise the tracker plots them from months-old elements and
        # the reentry watch lists objects that already burned up.
        cur.execute(
            """
            DELETE FROM tle_snapshots t
            USING satellites s
            WHERE s.id = t.satellite_id
              AND (s.status = 'decayed'
                   OR NOT EXISTS (SELECT 1 FROM tle_snapshots t2
                                  WHERE t2.satellite_id = t.satellite_id
                                    AND t2.captured_at > NOW() - (%s || ' days')::interval))
            """,
            (RETIRE_AFTER_DAYS,),
        )
        deleted += cur.rowcount
    if deleted:
        log.info("pruned %d stale TLE snapshots (retention: %d day(s))", deleted, days)
    return deleted


def main() -> None:
    group = sys.argv[1] if len(sys.argv) > 1 else "active"
    seed_group(group)
    linked = link_satellites_to_launches()
    log.info("linked %d satellites to launches", linked)
    prune_tle_snapshots()


if __name__ == "__main__":
    main()
