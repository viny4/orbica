"""One-shot data refresh for cron — the same syncs Airflow would run.

Pulls fresh launches/rockets/agencies (LL2), active-satellite TLEs + key
constellations (CelesTrak), real news (SNAPI), relinks satellites to launches,
and rebuilds the year-summary view. Each step is isolated: one failing source
(e.g. a rate-limited API) logs an error but never blocks the rest.

Run directly:  python -m src.sync.refresh
Run by cron:   scripts/sync.sh  (every 4h)
"""
from __future__ import annotations

import logging
import sys
import time
from datetime import datetime, timedelta, timezone

from src.clients.http_retry import UpstreamUnavailable
from src.db.pool import writing_as

# Recurring sync only needs recent + upcoming launches, not all of 1957→now.
# A 45-day lookback catches new launches and slipped schedules in a few pages,
# staying well under LL2's rate limit.
RECENT_DAYS = 45

# Agencies, rockets and pads (~1,100 rows) change a few times a month; refresh
# them daily instead of every 6h run. Launches still sync every run.
REFERENCE_MAX_AGE_HOURS = 24

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s"
)
log = logging.getLogger("sync")


MAX_LOGGED_ITEMS = 100


def _cap_item_lists(details: dict) -> dict:
    """Keep the first MAX_LOGGED_ITEMS of each list and record the real length.

    The TLE steps used to log every satellite they touched (~16k names, ~70 KB
    per tle-active row), which made sync_logs the largest table in the
    database. The /sync-logs page only needs a sample plus the true count.
    """
    capped = dict(details)
    for key, val in details.items():
        if isinstance(val, list) and len(val) > MAX_LOGGED_ITEMS:
            capped[key] = val[:MAX_LOGGED_ITEMS]
            capped[f"{key}_total"] = len(val)
        elif isinstance(val, dict):
            # The launches step nests per-entity stats (launches, rockets, ...).
            capped[key] = _cap_item_lists(val)
    return capped


def log_sync(job_name: str, status: str, records_added: int = 0, records_updated: int = 0, details: dict | None = None) -> None:
    import json
    from src.db.pool import cursor
    details = _cap_item_lists(details or {})
    try:
        with cursor() as cur:
            cur.execute(
                """
                INSERT INTO sync_logs (job_name, status, records_added, records_updated, details)
                VALUES (%s, %s, %s, %s, %s)
                """,
                (job_name, status, records_added, records_updated, json.dumps(details or {}))
            )
    except Exception as exc:
        log.error("Failed to write sync log for %s: %s", job_name, exc)


# Upstream source per step, stamped on every row the step writes
# (updated_source / updated_source_url, see data/schemas/40_update_audit.sql).
# Steps not listed derive data inside Orbica.
_STEP_SOURCE = {
    "launches": "Launch Library 2",
    "ll2-extras": "Launch Library 2",
    "space-track": "Space-Track",
    "satcat-fill": "CelesTrak SATCAT",
    "transmitters": "SatNOGS",
    "tle-history": "CelesTrak",
    "tle-missing": "Space-Track",
    "wikidata-images": "Wikidata",
}


def _source_for(step: str) -> str:
    return "CelesTrak" if step.startswith("tle-") and step not in _STEP_SOURCE else _STEP_SOURCE.get(step, "")


def _step(name: str, fn, *args) -> bool:
    """Run one step, timing it and swallowing exceptions so the job continues."""
    t = time.perf_counter()
    added = 0
    updated = 0
    details = {}
    try:
        with writing_as(name, _source_for(name)):
            res = fn(*args)
        if isinstance(res, tuple) and len(res) >= 2:
            added = res[0]
            updated = res[1]
            if len(res) > 2:
                details = res[2]
        elif isinstance(res, dict):
            added = res.get("added", 0)
            updated = res.get("updated", 0)
            details = res.get("details", res)
        elif isinstance(res, int):
            updated = res
            
        duration = time.perf_counter() - t
        if isinstance(details, dict):
            details["duration_seconds"] = round(duration, 2)
        
        log.info("OK   %-18s %.1fs", name, duration)
        log_sync(name, "success", added, updated, details)
        return True
    except UpstreamUnavailable as exc:
        # a third-party outage, not our failure: record it quietly
        log.warning("SKIP %-18s %s", name, exc)
        log_sync(name, "skipped", 0, 0, {"reason": str(exc), "duration_seconds": round(time.perf_counter() - t, 2)})
        return True
    except Exception as exc:
        duration = time.perf_counter() - t
        log.exception("FAIL %-18s %.1fs", name, duration)
        log_sync(name, "failure", 0, 0, {"error": str(exc), "duration_seconds": round(duration, 2)})
        return False


def main() -> int:
    import httpx

    from src.db.pool import refresh_year_summary
    from src.seed import (
        articles, enrich_derived, enrich_rocket_specs, enrich_satellites, enrich_spacetrack, extras, images,
        enrich_wikidata_images, historical_seed, link_launches, satellites_seed,
    )

    since = (datetime.now(timezone.utc) - timedelta(days=RECENT_DAYS)).strftime("%Y-%m-%d")
    log.info("---- refresh run start (launches since %s) ----", since)
    critical_ok = True

    # Core: launches + agencies + rockets (drives "new launch" updates).
    # Reference data still refreshes fully; only the launch scan is windowed.
    def run_launches():
        stats = historical_seed.main(launches_net_gte=since, reference_max_age_hours=REFERENCE_MAX_AGE_HOURS)
        entities = [v for v in stats.values() if isinstance(v, dict)]
        added = sum(s["added"] for s in entities)
        updated = sum(s["updated"] for s in entities)
        return added, updated, stats

    critical_ok &= _step("launches", run_launches)

    # Live-tracker orbits: active set first, then the big constellations.
    # Once CelesTrak is unreachable (connect error/timeout after retries), every
    # later group fails the same way — retrying each once stretched a run to 36
    # minutes. Skip the rest; the next run catches up. A 403 doesn't count: it's
    # per-file (often only active/starlink), and the small groups still download.
    celestrak_down = False

    def from_celestrak(fn, *args):
        nonlocal celestrak_down
        # CelesTrak outages (5xx), rate-limit blocks (403/429) and connection
        # errors are upstream problems: skip with a warning and keep the
        # existing data instead of failing the whole run.
        if celestrak_down:
            raise UpstreamUnavailable("CelesTrak unreachable earlier in this run")
        try:
            return fn(*args)
        except httpx.TransportError as exc:
            celestrak_down = True
            raise UpstreamUnavailable(f"CelesTrak unreachable: {exc}") from exc
        except httpx.HTTPStatusError as exc:
            code = exc.response.status_code
            if code in (403, 429) or code >= 500:
                raise UpstreamUnavailable(f"CelesTrak HTTP {code}") from exc
            raise

    def seed_tle(group: str):
        return from_celestrak(satellites_seed.seed_group, group)

    critical_ok &= _step("tle-active", seed_tle, "active")
    for group in ("starlink", "gps-ops", "galileo", "oneweb", "glo-ops", "iridium-NEXT", "globalstar", "orbcomm", "beidou", "kuiper"):
        if celestrak_down:
            log.warning("SKIP %-18s CelesTrak unreachable", f"tle-{group}")
            log_sync(f"tle-{group}", "skipped", details={"reason": "CelesTrak unreachable"})
            continue
        _step(f"tle-{group}", seed_tle, group)

    # Retention: the API only reads the newest TLE per satellite, so drop the
    # rest. Without this every sync appends ~16k rows forever (it once reached
    # 1.5M rows / 377 MB and filled the Neon free tier).
    # objects outside the CelesTrak groups: newest orbit from Space-Track
    # (or 'decayed' if it has re-entered), so none sit at stale positions
    _step("tle-missing", satellites_seed.fill_missing_tles)
    _step("prune-tle", satellites_seed.prune_tle_snapshots)

    # Space-Track SATCAT: decay dates, RCS size class, and the COSPAR designator +
    # launch date of new objects (best-effort; needs creds). Runs before linking.
    _step("space-track", enrich_spacetrack.enrich)
    # CelesTrak SATCAT: owner, object type, orbit regime + purpose for new objects
    # (fill-only), and fresh operational status. Before derived-fields, which
    # turns owner_code into an operator name.
    # Same CelesTrak host as the TLE groups: skip (not fail) when it's down.
    _step("satcat-fill", from_celestrak, enrich_satellites.fill_active)
    # URL slugs for objects added above, so they get a detail page and can be
    # tracked (the original slug backfill only covered what existed then).
    _step("satellite-slugs", satellites_seed.fill_missing_slugs)
    # Tie satellites back to their launch by COSPAR group (one launch per group).
    _step("link-launches", link_launches.link)
    # launches LL2 deleted/re-listed would otherwise stay 'upcoming' forever
    _step("overdue-upcoming", link_launches.resolve_overdue_upcoming)
    # Fill constellation specs + pad operators, refresh news, rebuild summary.
    _step("constellation-specs", satellites_seed.derive_constellation_specs)
    # Derive operator/description/constellation/etc. from data we already hold.
    _step("derived-fields", enrich_derived.enrich)
    _step("pad-operators", historical_seed.derive_pad_operators)
    # Derive rocket specs (propellants, Isp, thrust, last flight) from engines + launches.
    _step("rocket-specs", enrich_rocket_specs.enrich)
    # More data: people in space, stations, dockings, programs (LL2 mirror),
    # radio transmitters (SatNOGS), the Kp forecast (NOAA), and today's element
    # sets for the notable satellites (orbit history for accurate past passes).
    _step("ll2-extras", extras.sync_ll2_extras)
    _step("transmitters", extras.sync_transmitters)
    _step("kp-forecast", extras.sync_kp_forecast)
    _step("tle-history", extras.snapshot_notable_tles)
    # Wikidata photos for satellites we have no image for yet (one SPARQL call).
    _step("wikidata-images", enrich_wikidata_images.enrich)
    # licensed Wikimedia photos / logos for rockets and agencies still without one
    _step("entity-images", lambda: images.run(limit=60))
    # rockets still without a photo: their own launch photo, else a family
    # photo, marked as a stand-in so the exact search keeps trying
    _step("rocket-image-fallbacks", images.fill_fallbacks)
    _step("agency-logos", images.fill_agency_logos)
    critical_ok &= _step("news", articles.ingest)
    _step("year-summary", refresh_year_summary)

    # Sanity check the data this run left behind (counts vs floors and the
    # previous run). Recorded as its own job so alerting can watch one row.
    try:
        from src.sync import health

        healthy, health_details = health.check()
        for problem in health_details["problems"]:
            log.error("DATA HEALTH: %s", problem)
        log_sync("data-health", "success" if healthy else "failure", 0, 0, health_details)
    except Exception as exc:
        log.exception("data-health check could not run")
        log_sync("data-health", "failure", 0, 0, {"error": str(exc)})

    status = "success" if critical_ok else "failure"
    log_sync("refresh-run", status, 0, 0, {"message": "All steps executed", "critical_ok": critical_ok})
    log.info("---- refresh run end (%s) ----", "ok" if critical_ok else "with errors")
    return 0 if critical_ok else 1


if __name__ == "__main__":
    sys.exit(main())
