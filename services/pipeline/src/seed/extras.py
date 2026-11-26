"""More data for Orbica, refreshed on every sync (all idempotent upserts):

- people in space, space stations, docking events and programs (Launch
  Library 2, via its dev mirror: complete, and not rate-limited);
- satellite radio transmitters (SatNOGS DB);
- the 3-day planetary Kp forecast (NOAA SWPC);
- one element set per day for the notable satellites (tle_history), so past
  passes can be reconstructed from the elements in force at the time.
"""
from __future__ import annotations

import logging
import re
from typing import Any

import httpx

from src.clients.http_retry import UpstreamUnavailable, http_retry, is_transient
from src.clients.ll2 import LL2Client
from src.config import settings
from src.db.pool import cursor
from src.seed.mappers import g

log = logging.getLogger(__name__)

UA = {"User-Agent": "Orbica/1.0 (https://orbica.space)"}
# Crewed stations, Hubble and the Earth-observation satellites Your Sky predicts for.
NOTABLE_NORADS = [25544, 48274, 20580, 40697, 42063, 60989, 39084, 49260, 41877, 39634, 62261, 31698,
                  41335, 43437, 25994, 27424, 37849, 43013, 54234, 38771, 43689, 43010]


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:100]


def _img(v: Any) -> str | None:
    """LL2 2.3 images are objects ({image_url, thumbnail_url}); older ones are URLs."""
    if isinstance(v, dict):
        return v.get("image_url") or v.get("thumbnail_url")
    return v if isinstance(v, str) else None


def _date(v: Any) -> str | None:
    return v[:10] if isinstance(v, str) and len(v) >= 10 else None


def _names(items: Any, key: str = "name") -> str | None:
    vals = sorted({str(i[key]) for i in (items or []) if isinstance(i, dict) and i.get(key)})
    return ", ".join(vals) or None


def astronaut_row(a: dict[str, Any]) -> dict[str, Any]:
    name = a.get("name") or f"Astronaut {a['id']}"
    return {
        "ll2_id": a["id"], "name": name, "slug": f"{_slug(name)}-{a['id']}",
        "status": g(a, "status", "name"), "type": g(a, "type", "name"),
        "agency_name": g(a, "agency", "name"), "agency_abbrev": g(a, "agency", "abbrev"),
        "nationality": _names(a.get("nationality"), "nationality_name") or _names(a.get("nationality")),
        "date_of_birth": _date(a.get("date_of_birth")), "date_of_death": _date(a.get("date_of_death")),
        "bio": a.get("bio"), "image_url": _img(a.get("image")), "wiki_url": a.get("wiki") or None,
        "in_space": bool(a.get("in_space")), "flights_count": a.get("flights_count"),
        "spacewalks_count": a.get("spacewalks_count"), "time_in_space": a.get("time_in_space"),
        "eva_time": a.get("eva_time"), "first_flight": a.get("first_flight"), "last_flight": a.get("last_flight"),
    }


def station_row(s: dict[str, Any]) -> dict[str, Any]:
    orbit = s.get("orbit")
    return {
        "ll2_id": s["id"], "name": s.get("name"), "status": g(s, "status", "name"), "type": g(s, "type", "name"),
        "orbit": orbit.get("name") if isinstance(orbit, dict) else orbit,
        "founded": _date(s.get("founded")), "deorbited": _date(s.get("deorbited")),
        "description": s.get("description"), "image_url": _img(s.get("image")), "owners": _names(s.get("owners")),
    }


def docking_row(d: dict[str, Any]) -> dict[str, Any]:
    chaser = (g(d, "flight_vehicle_chaser", "spacecraft", "name") or g(d, "flight_vehicle_chaser", "name")
              or g(d, "payload_flight_chaser", "payload", "name") or g(d, "space_station_chaser", "name"))
    return {
        "ll2_id": d["id"], "docking": d.get("docking"), "departure": d.get("departure"),
        "location": g(d, "docking_location", "name"), "station": g(d, "space_station_target", "name"), "chaser": chaser,
    }


def program_row(p: dict[str, Any]) -> dict[str, Any]:
    name = p.get("name") or f"Program {p['id']}"
    return {
        "ll2_id": p["id"], "name": name, "slug": f"{_slug(name)}-{p['id']}", "type": g(p, "type", "name"),
        "description": p.get("description"), "image_url": _img(p.get("image")),
        "start_date": _date(p.get("start_date")), "end_date": _date(p.get("end_date")),
        "agencies": _names(p.get("agencies")), "info_url": p.get("info_url") or None, "wiki_url": p.get("wiki_url") or None,
    }


def transmitter_row(t: dict[str, Any]) -> dict[str, Any] | None:
    if not t.get("uuid") or not t.get("norad_cat_id"):
        return None
    return {
        "uuid": t["uuid"], "norad_id": t["norad_cat_id"], "description": t.get("description"), "mode": t.get("mode"),
        "downlink_low": t.get("downlink_low"), "downlink_high": t.get("downlink_high"), "uplink_low": t.get("uplink_low"),
        "baud": t.get("baud"), "status": t.get("status"), "service": t.get("service"), "alive": t.get("alive"),
    }


def _upsert(table: str, key: str, rows: list[dict[str, Any]]) -> int:
    if not rows:
        return 0
    cols = list(rows[0].keys())
    upd = [c for c in cols if c != key]
    # Skip unchanged rows (rewriting thousands every sync burned Supabase Disk IO).
    sql = (
        f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join(['%s'] * len(cols))}) "
        f"ON CONFLICT ({key}) DO UPDATE SET " + ", ".join(f"{c} = EXCLUDED.{c}" for c in upd) + ", updated_at = NOW()"
        f" WHERE ({', '.join(f'{table}.{c}' for c in upd)}) IS DISTINCT FROM ({', '.join(f'EXCLUDED.{c}' for c in upd)})"
    )
    with cursor() as cur:
        cur.executemany(sql, [tuple(r[c] for c in cols) for r in rows])
    return len(rows)


def sync_ll2_extras() -> tuple[int, int, dict]:
    with LL2Client(base_url=settings.ll2_dev_base_url) as c:
        people = [astronaut_row(a) for a in c.paginate("astronauts/", {"mode": "detailed"})]
        stations = [station_row(s) for s in c.paginate("space_stations/")]
        docks = [docking_row(d) for d in c.paginate("docking_events/")]
        programs = [program_row(p) for p in c.paginate("programs/")]
    n = _upsert("astronauts", "ll2_id", people) + _upsert("space_stations", "ll2_id", stations)
    n += _upsert("docking_events", "ll2_id", docks) + _upsert("programs", "ll2_id", programs)
    in_space = sum(1 for p in people if p["in_space"])
    return 0, n, {"astronauts": len(people), "in_space": in_space, "stations": len(stations), "dockings": len(docks), "programs": len(programs)}


@http_retry(attempts=3, cap=20)
def _fetch_transmitters() -> list[dict[str, Any]]:
    r = httpx.get("https://db.satnogs.org/api/transmitters/", params={"format": "json"}, headers=UA, timeout=90)
    r.raise_for_status()
    return r.json()


def sync_transmitters() -> tuple[int, int, dict]:
    # SatNOGS DB is a volunteer-run service and has outages (502 on
    # 2026-11-19). Transmitter lists barely change, so an outage is a skip.
    try:
        data = _fetch_transmitters()
    except Exception as exc:
        if is_transient(exc):
            raise UpstreamUnavailable(f"SatNOGS unreachable ({exc.__class__.__name__}: {str(exc)[:80]})") from exc
        raise
    rows = [x for x in (transmitter_row(t) for t in data) if x]
    return 0, _upsert("satellite_transmitters", "uuid", rows), {"transmitters": len(rows)}


def sync_kp_forecast() -> tuple[int, int, dict]:
    r = httpx.get("https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json", headers=UA, timeout=30)
    r.raise_for_status()
    rows = [
        {"time_tag": f"{x['time_tag']}Z", "kp": x.get("kp"), "observed": x.get("observed"), "noaa_scale": x.get("noaa_scale")}
        for x in r.json() if isinstance(x, dict) and x.get("time_tag")
    ]
    n = _upsert("space_weather_forecast", "time_tag", rows)
    with cursor() as cur:
        cur.execute("DELETE FROM space_weather_forecast WHERE time_tag < NOW() - INTERVAL '30 days'")
    return 0, n, {"rows": len(rows)}


def snapshot_notable_tles() -> tuple[int, int, dict]:
    """Keep today's element set for the notable satellites (and the 60 largest
    objects in low orbit); drop history older than a year."""
    with cursor() as cur:
        cur.execute(
            """
            INSERT INTO tle_history (satellite_id, day, tle_line1, tle_line2)
            SELECT DISTINCT ON (t.satellite_id) t.satellite_id, (t.captured_at AT TIME ZONE 'UTC')::date, t.tle_line1, t.tle_line2
              FROM tle_snapshots t JOIN satellites s ON s.id = t.satellite_id
             WHERE s.norad_id = ANY(%s)
                OR s.id IN (SELECT id FROM satellites WHERE rcs_m2 IS NOT NULL AND altitude_periapsis_km < 1200
                             AND reentry_date IS NULL ORDER BY rcs_m2 DESC LIMIT 60)
             ORDER BY t.satellite_id, t.captured_at DESC
            ON CONFLICT (satellite_id, day) DO NOTHING
            """,
            (NOTABLE_NORADS,),
        )
        added = cur.rowcount
        cur.execute("DELETE FROM tle_history WHERE day < CURRENT_DATE - 366")
    return added, 0, {}
