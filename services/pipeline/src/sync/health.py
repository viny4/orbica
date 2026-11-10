"""Post-sync sanity checks: did this run leave the data looking healthy?

A sync can "succeed" step by step and still leave bad data behind, e.g. a
source returning a truncated feed or a launch API returning nothing. This
measures a few headline numbers after every run, compares them with fixed
floors and with the previous run, and records a `data-health` row in
sync_logs (status "failure" with the reasons when something looks wrong), so
alerting can key off a single job.

The thresholds sit well below normal values (Nov 2026: ~28k satellites,
~16.8k with a TLE from the last two days, ~480 upcoming launches) so normal
day-to-day variation never trips them.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

# Absolute floors.
MIN_FRESH_TLE_SATELLITES = 10_000   # satellites with a TLE captured in the last 2 days
MIN_UPCOMING_LAUNCHES = 20
MIN_RECENT_ARTICLES = 1             # published in the last 3 days
MAX_SPACE_WEATHER_AGE_HOURS = 24

# Relative: the catalogue only grows (decayed objects keep their row), so any
# real drop means rows were deleted.
MAX_SATELLITE_DROP = 0.02


@dataclass
class Metrics:
    satellites: int
    fresh_tle_satellites: int
    upcoming_launches: int
    recent_articles: int
    space_weather_age_hours: float | None


def evaluate(now: Metrics, previous_satellites: int | None) -> list[str]:
    """Return human-readable problems; an empty list means healthy."""
    problems = []
    if previous_satellites and now.satellites < previous_satellites * (1 - MAX_SATELLITE_DROP):
        problems.append(
            f"satellites dropped from {previous_satellites:,} to {now.satellites:,}"
        )
    if now.fresh_tle_satellites < MIN_FRESH_TLE_SATELLITES:
        problems.append(
            f"only {now.fresh_tle_satellites:,} satellites have a TLE from the last 2 days "
            f"(floor {MIN_FRESH_TLE_SATELLITES:,})"
        )
    if now.upcoming_launches < MIN_UPCOMING_LAUNCHES:
        problems.append(
            f"only {now.upcoming_launches} upcoming launches (floor {MIN_UPCOMING_LAUNCHES})"
        )
    if now.recent_articles < MIN_RECENT_ARTICLES:
        problems.append("no news articles published in the last 3 days")
    if now.space_weather_age_hours is None:
        problems.append("no space weather readings at all")
    elif now.space_weather_age_hours > MAX_SPACE_WEATHER_AGE_HOURS:
        problems.append(
            f"newest space weather reading is {now.space_weather_age_hours:.0f} h old"
        )
    return problems


def measure() -> tuple[Metrics, int | None]:
    """Current metrics, plus the satellite count the last health check saw."""
    from src.db.pool import cursor

    with cursor() as cur:
        cur.execute(
            """
            SELECT
              (SELECT count(*) FROM satellites) AS satellites,
              (SELECT count(DISTINCT satellite_id) FROM tle_snapshots
                WHERE captured_at > NOW() - INTERVAL '2 days') AS fresh_tle_satellites,
              (SELECT count(*) FROM launch_events
                WHERE outcome = 'upcoming' AND launch_time > NOW()) AS upcoming_launches,
              (SELECT count(*) FROM articles
                WHERE published_at > NOW() - INTERVAL '3 days') AS recent_articles,
              (SELECT EXTRACT(EPOCH FROM NOW() - max(captured_at)) / 3600
                 FROM space_weather) AS space_weather_age_hours
            """
        )
        row = cur.fetchone()
        cur.execute(
            """
            SELECT (details->'metrics'->>'satellites')::int AS satellites
              FROM sync_logs
             WHERE job_name = 'data-health' AND details ? 'metrics'
             ORDER BY timestamp DESC
             LIMIT 1
            """
        )
        prev = cur.fetchone()

    age = row["space_weather_age_hours"]
    metrics = Metrics(
        satellites=row["satellites"],
        fresh_tle_satellites=row["fresh_tle_satellites"],
        upcoming_launches=row["upcoming_launches"],
        recent_articles=row["recent_articles"],
        space_weather_age_hours=round(float(age), 1) if age is not None else None,
    )
    return metrics, (prev["satellites"] if prev else None)


def check() -> tuple[bool, dict]:
    """Measure and evaluate; returns (healthy, details for sync_logs)."""
    metrics, previous = measure()
    problems = evaluate(metrics, previous)
    return not problems, {"metrics": asdict(metrics), "problems": problems}
