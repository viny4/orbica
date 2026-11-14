"""What happened on each flight: timeline events and boosters (with landings).

Launch Library 2 returns these inside every launch fetched with
mode=detailed (which the sync already uses):
  - timeline: [{relative_time: "-PT38M" | "P0D" | "PT2M26S", type: {abbrev, description}}]
  - rocket.launcher_stage: [{type, reused, launcher_flight_number,
      turn_around_time_days, launcher: {serial_number, flights},
      landing: {attempt, success, description, location: {name},
                type: {abbrev, name}}}]
For each launch in a batch, the stored rows are replaced with what the source
says now (so a scrubbed or edited timeline doesn't leave stale events).
"""
from __future__ import annotations

import re
from typing import Any, Iterable

from src.db.pool import cursor
from src.seed.mappers import g

_DURATION = re.compile(
    r"^(?P<sign>-)?P(?:(?P<d>\d+(?:\.\d+)?)D)?(?:T(?:(?P<h>\d+(?:\.\d+)?)H)?(?:(?P<m>\d+(?:\.\d+)?)M)?(?:(?P<s>\d+(?:\.\d+)?)S)?)?$"
)


def iso_duration_seconds(value: str | None) -> int | None:
    """'-PT38M' → -2280, 'P0D' → 0, 'PT2M26S' → 146, 'PT1H2M3.5S' → 3724."""
    if not value:
        return None
    m = _DURATION.match(value.strip())
    if not m or not any(m.group(k) for k in ("d", "h", "m", "s")):
        return None
    secs = (
        float(m.group("d") or 0) * 86400
        + float(m.group("h") or 0) * 3600
        + float(m.group("m") or 0) * 60
        + float(m.group("s") or 0)
    )
    return int(round(-secs if m.group("sign") else secs))


def timeline_rows(launch: dict[str, Any]) -> list[tuple[int, int, str, str | None]]:
    """(seq, t_offset_s, abbrev, description) for each parseable event."""
    out = []
    for e in launch.get("timeline") or []:
        t = iso_duration_seconds(e.get("relative_time"))
        abbrev = g(e, "type", "abbrev")
        if t is None or not abbrev:
            continue
        out.append((len(out), t, str(abbrev)[:80], g(e, "type", "description")))
    return out


def booster_rows(launch: dict[str, Any]) -> list[tuple]:
    out = []
    for st in g(launch, "rocket", "launcher_stage") or []:
        landing = st.get("landing") or {}
        out.append(
            (
                len(out),
                g(st, "type") if isinstance(st.get("type"), str) else g(st, "type", "name"),
                g(st, "launcher", "serial_number"),
                st.get("launcher_flight_number"),
                g(st, "launcher", "flights"),
                st.get("reused"),
                st.get("turn_around_time_days"),
                landing.get("attempt"),
                landing.get("success"),
                g(landing, "type", "abbrev"),
                g(landing, "type", "name"),
                g(landing, "location", "name"),
                landing.get("description") or None,
            )
        )
    return out


def store(pairs: Iterable[tuple[str, dict[str, Any]]]) -> tuple[int, int]:
    """Replace timeline + booster rows for each (launch_events.id, LL2 launch).

    Returns (timeline events written, boosters written).
    """
    # One entry per launch (the last wins): a launch listed twice would have
    # its rows deleted once and inserted twice, breaking the primary key.
    pairs = list({lid: launch for lid, launch in pairs if lid}.items())
    if not pairs:
        return 0, 0
    ids = [lid for lid, _ in pairs]
    events = [(lid, *row) for lid, launch in pairs for row in timeline_rows(launch)]
    boosters = [(lid, *row) for lid, launch in pairs for row in booster_rows(launch)]
    with cursor() as cur:
        cur.execute("DELETE FROM launch_timeline_events WHERE launch_id = ANY(%s::uuid[])", (ids,))
        cur.execute("DELETE FROM launch_boosters WHERE launch_id = ANY(%s::uuid[])", (ids,))
        if events:
            cur.executemany(
                "INSERT INTO launch_timeline_events (launch_id, seq, t_offset_s, abbrev, description) "
                "VALUES (%s, %s, %s, %s, %s)",
                events,
            )
        if boosters:
            cur.executemany(
                "INSERT INTO launch_boosters (launch_id, seq, stage_type, serial, booster_flight, "
                "booster_total_flights, reused, turnaround_days, landing_attempt, landing_success, "
                "landing_type, landing_type_name, landing_location, landing_description) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                boosters,
            )
    return len(events), len(boosters)
