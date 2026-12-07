"""Daily project audit: is what Orbica shows complete and true?

Sections (each returns a summary and a list of problems):
  content   rockets / agencies missing photos, logos or descriptions
  3d        rockets missing the specs the 3D model is built from; new
            satellites with no orbit data (not drawn in 3D or on the tracker)
  tracker   our satellite positions vs independent sources: ISS vs
            wheretheiss.at, and a few well-known satellites propagated from our
            stored TLE vs CelesTrak's current elements
  data      synced launch data: duplicates, impossible states, and a sample of
            upcoming launch times cross-checked with Launch Library 2
  workflows failed GitHub Actions runs in the last 24 h (logged as code
            errors with the failing step and error lines, for the auto-fix)
  intel     space weather vs NOAA live, conjunction and reentry tables fresh
            and plausible, reentry perigees vs the latest TLE

Every problem is written to ops_logs (7 days) and one report is sent to
Telegram. Problems are data, not code: the AI auto-fix skips them.

Run: python -m src.ops.audit [--only tracker,intel] [--dry-run]
"""
from __future__ import annotations

import argparse
import logging
import math
import os
import sys
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Callable

import httpx

log = logging.getLogger("audit")
UA = {"User-Agent": "orbica-audit/1.0 (+https://orbica.space)"}

# Thresholds
TRACK_WARN_KM = 25.0       # our position vs a reference
ISS_WARN_KM = 50.0         # wheretheiss.at uses its own TLE; allow a little more
KP_DIFF_MAX = 1.5          # our latest Kp vs NOAA now
INTEL_MAX_AGE_H = 18       # sync runs every 12 h
REENTRY_PERIGEE_DIFF_KM = 25.0
LL2_TIME_DIFF_H = 18       # sync lag up to 12 h is normal
REFERENCE_SATS = {25544: "ISS", 20580: "Hubble", 48274: "Tiangong", 43013: "NOAA-20", 25994: "Terra"}


@dataclass
class Section:
    name: str
    summary: str = ""
    problems: list[str] = field(default_factory=list)
    level: str = "warning"  # level for this section's problems in ops_logs


# ── geometry ────────────────────────────────────────────────────────────────

WGS84_A = 6378.137
WGS84_F = 1 / 298.257223563


def gmst(jd_ut1: float) -> float:
    """Greenwich mean sidereal time, radians (IAU 1982, as used with SGP4)."""
    t = (jd_ut1 - 2451545.0) / 36525.0
    sec = 67310.54841 + (876600.0 * 3600 + 8640184.812866) * t + 0.093104 * t * t - 6.2e-6 * t ** 3
    return math.radians((sec % 86400) / 240.0) % (2 * math.pi)


def teme_to_ecef(r: tuple[float, float, float], jd: float) -> tuple[float, float, float]:
    g = gmst(jd)
    c, s = math.cos(g), math.sin(g)
    return (c * r[0] + s * r[1], -s * r[0] + c * r[1], r[2])


def geodetic_to_ecef(lat_deg: float, lon_deg: float, alt_km: float) -> tuple[float, float, float]:
    lat, lon = math.radians(lat_deg), math.radians(lon_deg)
    e2 = WGS84_F * (2 - WGS84_F)
    n = WGS84_A / math.sqrt(1 - e2 * math.sin(lat) ** 2)
    return ((n + alt_km) * math.cos(lat) * math.cos(lon), (n + alt_km) * math.cos(lat) * math.sin(lon),
            (n * (1 - e2) + alt_km) * math.sin(lat))


def dist(a: tuple[float, ...], b: tuple[float, ...]) -> float:
    return math.dist(a, b)


def propagate(l1: str, l2: str, when: datetime) -> tuple[float, float, float] | None:
    """TEME position (km) at `when`, or None if SGP4 fails (e.g. decayed)."""
    from sgp4.api import Satrec, jday

    sat = Satrec.twoline2rv(l1, l2)
    jd, fr = jday(when.year, when.month, when.day, when.hour, when.minute, when.second + when.microsecond / 1e6)
    err, r, _ = sat.sgp4(jd, fr)
    return None if err else tuple(r)


def tle_epoch(l1: str) -> datetime:
    """UTC epoch from TLE line 1 (columns 19-32: YYDDD.DDDDDDDD)."""
    yy, doy = int(l1[18:20]), float(l1[20:32])
    year = 2000 + yy if yy < 57 else 1900 + yy
    return datetime(year, 1, 1, tzinfo=timezone.utc) + timedelta(days=doy - 1)


def _jd(when: datetime) -> float:
    from sgp4.api import jday

    jd, fr = jday(when.year, when.month, when.day, when.hour, when.minute, when.second)
    return jd + fr


def perigee_km(l2: str) -> float:
    """Perigee altitude from TLE line 2 (mean motion + eccentricity)."""
    ecc = float("0." + l2[26:33].strip())
    n = float(l2[52:63]) * 2 * math.pi / 86400  # rad/s
    a = (398600.4418 / n ** 2) ** (1 / 3)
    return a * (1 - ecc) - 6378.137


# ── sections ────────────────────────────────────────────────────────────────

# Placeholders and gaps we checked by hand (Wikipedia / Wikidata: no reliable
# photo or logo exists). They are not problems, so the daily audit only reports
# new gaps. Remove a name here once it gets an image or logo.
PLACEHOLDER_ROCKETS = {"Unknown Launch Vehicle"}
# Upcoming rockets whose size is not published anywhere yet (not a data bug).
KNOWN_NO_SIZE = {"Mir"}
KNOWN_NO_PHOTO = {"SS-520-4", "SS-520-5", "OS-M1"}
KNOWN_NO_LOGO = {
    "Production Corporation Polyot", "Sea Launch", "ExPace",
    "Institute of Space and Astronautical Science", "ISC Kosmotras",
    "Seventh Ministry of Machine Building Industry", "Eurockot Launch Services",
    "Ministry of Aerospace Industry", "Ministry of Space Industry", "Israeli Space Agency",
    "Science and Engineering Research Council", "European Space Research Organisation",
    "Starsem SA", "European Launcher Development Organisation", "Makeyev Rocket Design Bureau",
    "Royal Aircraft Establishment", "Weapons Research Establishment", "OneSpace",
    "Convair", "Space Services Inc.", "Unknown",
}


def check_content(cur) -> Section:
    s = Section("Content")
    cur.execute("""SELECT name, image_url, description, total_launches FROM rocket_vehicles
                    WHERE name <> ALL(%s)""", (sorted(PLACEHOLDER_ROCKETS),))
    rockets = cur.fetchall()
    cur.execute("""SELECT a.name, a.logo_url FROM agencies a
                    WHERE EXISTS (SELECT 1 FROM launch_events l WHERE l.agency_id = a.id)""")
    agencies = cur.fetchall()
    cur.execute("""SELECT count(*) AS n FROM launch_events
                    WHERE outcome = 'upcoming' AND launch_time < now() + interval '7 days'
                      AND (mission_description IS NULL OR mission_description = '')""")
    m = cur.fetchone()

    no_img = [r for r in rockets if not r["image_url"]]
    no_desc = [r for r in rockets if not r["description"]]
    no_logo = [a for a in agencies if not a["logo_url"]]
    flown = [r["name"] for r in sorted(no_img, key=lambda r: -(r["total_launches"] or 0))
             if (r["total_launches"] or 0) > 0 and r["name"] not in KNOWN_NO_PHOTO]
    new_logo = [a["name"] for a in no_logo if a["name"] not in KNOWN_NO_LOGO]
    known = len(no_img) - len([r for r in no_img if r["name"] not in KNOWN_NO_PHOTO]) + \
        len(no_logo) - len(new_logo)

    s.summary = (f"rockets: {len(rockets) - len(no_img)}/{len(rockets)} with photo, "
                 f"{len(rockets) - len(no_desc)}/{len(rockets)} described; "
                 f"agencies that launch: {len(agencies) - len(no_logo)}/{len(agencies)} with logo"
                 f" ({known} known gaps not reported)")
    if flown:
        s.problems.append(f"{len(flown)} rockets that have flown have no photo, e.g. {', '.join(flown[:5])}")
    if new_logo:
        s.problems.append(f"{len(new_logo)} launching agencies have no logo, e.g. {', '.join(new_logo[:5])}")
    if m["n"]:
        s.problems.append(f"{m['n']} launches in the next 7 days have no mission description")
    return s


def check_3d(cur) -> Section:
    s = Section("3D models")
    # Flown rockets with no published size are known gaps (old variants, obscure
    # vehicles; the curated list in enrich_rocket_specs covers the documented
    # ones). Only a rocket with an upcoming launch and no size is a problem.
    cur.execute("""SELECT array_agg(r.name ORDER BY r.name) FILTER (WHERE up) AS names,
                          count(*) FILTER (WHERE up) AS n, count(*) AS total
                     FROM (SELECT r.name, EXISTS (SELECT 1 FROM launch_events l
                                  WHERE l.rocket_id = r.id AND l.outcome = 'upcoming') AS up, r.total_launches
                             FROM rocket_vehicles r
                            WHERE (r.height_m IS NULL OR r.diameter_m IS NULL)
                              AND r.name <> ALL(%s)) r
                    WHERE r.up OR r.total_launches > 0""", (list(PLACEHOLDER_ROCKETS | KNOWN_NO_SIZE),))
    r = cur.fetchone()
    cur.execute("""SELECT count(*) AS n, array_agg(s.name ORDER BY s.created_at DESC) AS names FROM satellites s
                    WHERE s.created_at > now() - interval '3 days' AND coalesce(s.status, 'active') <> 'decayed'
                      AND NOT EXISTS (SELECT 1 FROM tle_snapshots t WHERE t.satellite_id = s.id)""")
    n = cur.fetchone()
    # Only objects we actually draw (they have a TLE) but from an old one are a
    # problem. Objects with no TLE at all are ones Space-Track publishes no
    # orbit for (mostly classified): not on the tracker, nothing to fix.
    cur.execute("""SELECT count(*) FILTER (WHERE last IS NOT NULL AND last < now() - interval '7 days') AS n,
                          count(*) FILTER (WHERE last IS NULL) AS no_public
                     FROM (SELECT (SELECT max(t.captured_at) FROM tle_snapshots t WHERE t.satellite_id = s.id) AS last
                             FROM satellites s WHERE s.status = 'active') x""")
    stale = cur.fetchone()
    s.summary = f"{r['total']} flown/upcoming rockets drawn with a generic shape ({r['total'] - r['n']} known gaps not reported); {stale['n']:,} satellites drawn from a TLE older than 7 days; {stale['no_public']:,} in orbit with no public orbit (classified, not shown)"
    if r["n"]:
        s.problems.append(f"{r['n']} rockets with an upcoming launch lack height/diameter, so the 3D model is a guess: {', '.join((r['names'] or [])[:6])}")
    if n["n"]:
        s.problems.append(f"{n['n']} satellites added in the last 3 days have no orbit data yet (not in 3D / tracker): {', '.join((n['names'] or [])[:5])}")
    if stale["n"] > 50:
        s.problems.append(f"{stale['n']:,} satellites are drawn from a TLE older than 7 days (stale positions)")
    return s


def check_tracker(cur, http: httpx.Client) -> Section:
    s = Section("Tracker accuracy", level="error")
    now = datetime.now(timezone.utc)
    cur.execute("""SELECT DISTINCT ON (s.norad_id) s.norad_id, t.tle_line1, t.tle_line2, t.captured_at
                     FROM satellites s JOIN tle_snapshots t ON t.satellite_id = s.id
                    WHERE s.norad_id = ANY(%s) ORDER BY s.norad_id, t.captured_at DESC""", (list(REFERENCE_SATS),))
    ours = {r["norad_id"]: r for r in cur.fetchall()}
    cur.execute("SELECT max(timestamp) AS at FROM sync_logs WHERE job_name = 'tle-active' AND status = 'success'")
    last_sync = cur.fetchone()["at"]
    results = []
    for norad, label in REFERENCE_SATS.items():
        row = ours.get(norad)
        if not row:
            s.problems.append(f"{label} ({norad}) has no TLE in our database")
            continue
        mine = propagate(row["tle_line1"], row["tle_line2"], now)
        if mine is None:
            s.problems.append(f"{label}: SGP4 failed on our stored TLE")
            continue
        try:
            txt = http.get(f"https://celestrak.org/NORAD/elements/gp.php?CATNR={norad}&FORMAT=tle", timeout=20).text.strip().splitlines()
            ref = propagate(txt[-2].strip(), txt[-1].strip(), now) if len(txt) >= 2 else None
        except Exception as exc:  # noqa: BLE001
            log.warning("celestrak %s: %s", norad, exc)
            ref = None
        if ref is not None:
            d = dist(mine, ref)
            results.append(f"{label} {d:.1f} km")
            if d > TRACK_WARN_KM:
                age = (now - row["captured_at"]).total_seconds() / 3600
                # After a maneuver CelesTrak can go days without a new set, then
                # publish one between our syncs. CelesTrak publishes a set a few
                # hours after its epoch, so a newer reference set whose epoch is
                # within 6 h of our last sync (or after it) most likely appeared
                # after that sync, and the next sync stores it. That gap isn't a bug.
                ref_epoch, our_epoch = tle_epoch(txt[-2]), tle_epoch(row["tle_line1"])
                if last_sync and ref_epoch > our_epoch and ref_epoch > last_sync - timedelta(hours=6):
                    results[-1] += " (CelesTrak has a newer set since our last sync, likely a maneuver)"
                else:
                    s.problems.append(f"{label}: our position is {d:.0f} km from CelesTrak's current orbit (our TLE is {age:.0f} h old)")
        if norad == 25544:
            try:
                j = http.get("https://api.wheretheiss.at/v1/satellites/25544", timeout=20).json()
                t = datetime.fromtimestamp(j["timestamp"], tz=timezone.utc)
                p = propagate(row["tle_line1"], row["tle_line2"], t)
                if p:
                    d = dist(teme_to_ecef(p, _jd(t)), geodetic_to_ecef(j["latitude"], j["longitude"], j["altitude"]))
                    results.append(f"ISS vs wheretheiss.at {d:.1f} km")
                    if d > ISS_WARN_KM:
                        s.problems.append(f"ISS: {d:.0f} km from wheretheiss.at's live position")
            except Exception as exc:  # noqa: BLE001
                log.warning("wheretheiss: %s", exc)
    s.summary = "; ".join(results) or "no reference could be reached"
    return s


def check_data(cur, http: httpx.Client) -> Section:
    s = Section("Synced data")
    cur.execute("""SELECT count(*) AS n FROM (SELECT name, date_trunc('minute', launch_time) FROM launch_events
                    WHERE launch_time IS NOT NULL GROUP BY 1, 2 HAVING count(*) > 1) d""")
    dup = cur.fetchone()["n"]
    cur.execute("SELECT count(*) AS n FROM launch_events WHERE outcome = 'upcoming' AND launch_time < now() - interval '2 days'")
    stuck = cur.fetchone()["n"]
    cur.execute("SELECT count(*) AS n FROM launch_events WHERE outcome IN ('success','failure','partial_failure') AND launch_time > now() + interval '1 hour'")
    future_done = cur.fetchone()["n"]
    cur.execute("SELECT count(*) AS n FROM launch_events WHERE launch_year IS DISTINCT FROM extract(year FROM launch_time AT TIME ZONE 'UTC')::int AND launch_time IS NOT NULL")
    year = cur.fetchone()["n"]
    cur.execute("SELECT count(*) AS n FROM satellites WHERE launch_date > current_date + 1")
    sat_future = cur.fetchone()["n"]
    for n, what in [(dup, "duplicate launches (same name and minute)"), (stuck, "launches still 'upcoming' more than 2 days after their time"),
                    (future_done, "launches marked flown but dated in the future"), (year, "launches whose year doesn't match their date"),
                    (sat_future, "satellites with a launch date in the future")]:
        if n:
            s.problems.append(f"{n} {what}")
    checked = mism = 0
    try:
        r = http.get("https://ll.thespacedevs.com/2.3.0/launches/upcoming/", params={"limit": 15, "mode": "list"}, timeout=30)
        if r.status_code == 200:
            for item in r.json().get("results", []):
                # Match on LL2's id: placeholder names ("Unknown Payload", "TBD") are shared by several launches.
                cur.execute("SELECT launch_time FROM launch_events WHERE ll2_uuid::text = %s", (str(item.get("id")),))
                row = cur.fetchone()
                if not row:
                    cur.execute("""SELECT launch_time FROM launch_events WHERE name = %s AND outcome = 'upcoming'
                                   ORDER BY abs(extract(epoch FROM launch_time - %s::timestamptz)) LIMIT 1""",
                                (item.get("name"), item.get("net")))
                    row = cur.fetchone()
                net = item.get("net")
                if not row or not net or not row["launch_time"]:
                    continue
                checked += 1
                diff = abs((row["launch_time"] - datetime.fromisoformat(net.replace("Z", "+00:00"))).total_seconds()) / 3600
                if diff > LL2_TIME_DIFF_H:
                    mism += 1
                    s.problems.append(f"{item['name']}: our time is {diff:.0f} h off Launch Library 2")
        else:
            log.info("LL2 cross-check skipped: HTTP %s", r.status_code)
    except Exception as exc:  # noqa: BLE001
        log.warning("LL2 cross-check: %s", exc)
    s.summary = f"{checked} upcoming launches cross-checked with LL2, {mism} off; integrity checks {'clean' if not s.problems else 'found issues'}"
    return s


def check_intel(cur, http: httpx.Client) -> Section:
    s = Section("Intel")
    now = datetime.now(timezone.utc)
    cur.execute("SELECT kp, solar_wind_kms, captured_at FROM space_weather ORDER BY captured_at DESC LIMIT 1")
    w = cur.fetchone()
    noaa_kp = None
    try:
        rows = http.get("https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json", timeout=20).json()
        last = rows[-1]
        noaa_kp = float(last["Kp"] if isinstance(last, dict) else last[1])
    except Exception as exc:  # noqa: BLE001
        log.warning("noaa kp: %s", exc)
    if not w:
        s.problems.append("no space weather rows at all")
    else:
        age = (now - w["captured_at"]).total_seconds() / 3600
        if age > INTEL_MAX_AGE_H:
            s.problems.append(f"space weather is {age:.0f} h old")
        if noaa_kp is not None and w["kp"] is not None and abs(float(w["kp"]) - noaa_kp) > KP_DIFF_MAX and age < 3:
            s.problems.append(f"our Kp {float(w['kp']):.1f} vs NOAA now {noaa_kp:.1f}")
    cur.execute("""SELECT count(*) AS n, max(computed_at) AS at, count(*) FILTER (WHERE miss_km < 0 OR rel_speed_kms <= 0 OR rel_speed_kms > 20) AS bad,
                          count(*) FILTER (WHERE tca > now()) AS future FROM conjunctions""")
    c = cur.fetchone()
    if not c["n"]:
        s.problems.append("no conjunctions computed")
    else:
        if c["at"] and (now - c["at"]).total_seconds() / 3600 > INTEL_MAX_AGE_H:
            s.problems.append(f"conjunctions last computed {(now - c['at']).total_seconds() / 3600:.0f} h ago")
        if c["bad"]:
            s.problems.append(f"{c['bad']} conjunctions have impossible miss distance or speed")
        if not c["future"]:
            s.problems.append("every listed close approach is already in the past")
    cur.execute("""SELECT r.name, r.perigee_km, r.computed_at, t.tle_line2 FROM reentries r
                     JOIN LATERAL (SELECT tle_line2 FROM tle_snapshots WHERE satellite_id = r.satellite_id ORDER BY captured_at DESC LIMIT 1) t ON true
                    ORDER BY r.perigee_km LIMIT 8""")
    off = 0
    reentries = cur.fetchall()
    for r in reentries:
        try:
            p = perigee_km(r["tle_line2"])
        except (ValueError, ZeroDivisionError):
            continue
        if abs(p - float(r["perigee_km"])) > REENTRY_PERIGEE_DIFF_KM:
            off += 1
            s.problems.append(f"reentry {r['name']}: listed perigee {float(r['perigee_km']):.0f} km, latest TLE says {p:.0f} km")
    cur.execute("""SELECT count(*) AS n FROM reentries r JOIN satellites s ON s.id = r.satellite_id WHERE s.status = 'decayed'""")
    gone = cur.fetchone()["n"]
    if gone:
        s.problems.append(f"{gone} objects in the reentry list have already decayed")
    s.summary = (f"Kp ours {float(w['kp']) if w and w['kp'] is not None else '—'} / NOAA {noaa_kp if noaa_kp is not None else '—'}; "
                 f"{c['n']} conjunctions; {len(reentries)} lowest reentries checked, {off} off")
    return s


def _gh(*args: str) -> str:
    import subprocess

    return subprocess.run(["gh", *args], capture_output=True, text=True, timeout=120, check=True).stdout


def check_workflows(cur, http: httpx.Client) -> Section:
    """Failed GitHub Actions runs in the last 24 h → ops_logs errors (the auto-fix works from these)."""
    import json as _json
    import re
    import shutil
    from datetime import timedelta

    from src.ops import log as opslog

    s = Section("Workflows", level="error")
    if not shutil.which("gh"):
        s.summary = "skipped (no gh CLI)"
        return s
    hours = int(os.environ.get("AUDIT_WORKFLOW_HOURS", "24"))
    since = (datetime.now(timezone.utc) - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        runs = _json.loads(_gh("run", "list", "--status", "failure", "--created", f">={since}", "--limit", "30",
                               "--json", "databaseId,workflowName,url,displayTitle"))
    except Exception as exc:  # noqa: BLE001 - no auth locally etc.
        s.summary = f"skipped (gh: {type(exc).__name__})"
        return s
    total = _json.loads(_gh("run", "list", "--created", f">={since}", "--limit", "200", "--json", "databaseId"))
    seen: set[str] = set()
    for r in runs:
        if r["workflowName"] in ("Auto-fix", "Daily audit"):
            continue
        try:
            jobs = _json.loads(_gh("run", "view", str(r["databaseId"]), "--json", "jobs"))["jobs"]
            step = next((f"{j['name']} › {st['name']}" for j in jobs if j.get("conclusion") == "failure"
                         for st in j.get("steps", []) if st.get("conclusion") == "failure"), "unknown step")
            tail = _gh("run", "view", str(r["databaseId"]), "--log-failed")[-20000:]
        except Exception as exc:  # noqa: BLE001
            step, tail = "unknown step", ""
            log.warning("gh run view %s: %s", r["databaseId"], exc)
        errs = [re.sub(r"^[^\t]*\t[^\t]*\t\S+ ", "", ln).strip() for ln in tail.splitlines()
                if re.search(r"error|failed|exception|traceback|assert", ln, re.I)][-3:]
        msg = f"workflow {r['workflowName']} failed at {step}: " + (" | ".join(errs)[:600] or "see run log")
        fp = opslog.fingerprint(f"gh.{r['workflowName']}", step)
        if fp in seen:
            continue
        seen.add(fp)
        s.problems.append(f"{r['workflowName']}: failed at {step}")
        opslog.write(f"gh:{r['workflowName']}", step, msg, level="error", details={"kind": "code"}, fingerprint=fp, run_url=r["url"])
    s.summary = f"{len(total)} runs in {hours} h, {len(runs)} failed"
    return s


SECTIONS: dict[str, Callable[..., Section]] = {
    "content": check_content, "3d": check_3d, "tracker": check_tracker, "data": check_data, "intel": check_intel,
    "workflows": check_workflows}


def run(only: list[str] | None = None, dry_run: bool = False) -> list[Section]:
    from src.db.pool import cursor
    from src.ops import log as opslog

    run_url = os.environ.get("RUN_URL", "")
    out: list[Section] = []
    with httpx.Client(headers=UA, follow_redirects=True) as http:
        for key, fn in SECTIONS.items():
            if only and key not in only:
                continue
            try:
                with cursor() as cur:  # own transaction: a failing query can't poison the next check
                    sec = fn(cur, http) if key in ("tracker", "data", "intel", "workflows") else fn(cur)
            except Exception as exc:  # noqa: BLE001 - one broken check must not hide the others
                log.exception("check %s crashed", key)
                sec = Section(key, "check crashed", [f"the {key} check crashed: {type(exc).__name__}: {exc}"[:300]], level="error")
                if not dry_run:  # a crash is a code problem: give it to the auto-fix
                    opslog.write("audit", key, f"audit check {key} crashed: {type(exc).__name__}: {exc}", level="error",
                                 details={"kind": "code", "module": "services/pipeline/src/ops/audit.py"},
                                 fingerprint=opslog.fingerprint("audit", f"{key} {type(exc).__name__}"), run_url=run_url)
                    sec.problems = []  # reported via the log; keep the summary short
                    sec.summary = f"crashed ({type(exc).__name__}); queued for AI fix"
            out.append(sec)
            log.info("%s: %s | %d problems", sec.name, sec.summary, len(sec.problems))
            if not dry_run:
                opslog.write("audit", key, sec.summary, level="info", run_url=run_url)
                for p in sec.problems if key != "workflows" else []:
                    opslog.write("audit", key, p, level=sec.level, details={"kind": "data"},
                                 fingerprint=opslog.fingerprint(f"audit.{key}", p), run_url=run_url)
    return out


def report(sections: list[Section]) -> None:
    from src import notify

    count = sum(len(s.problems) for s in sections)
    worst = "critical" if any(s.level == "error" and s.problems for s in sections) else ("warning" if count else "info")
    notify.emit(
        "audit.report", "Daily audit: all checks passed" if not count else f"Daily audit: {count} problems found",
        {"checks": len(sections), "problem_count": count, "run": os.environ.get("RUN_URL", ""),
         "sections": [{"name": s.name, "summary": s.summary, "problems": s.problems} for s in sections]},
        severity=worst, source="Orbica audit · audit.yml",
        key=f"audit.report:{datetime.now(timezone.utc):%Y-%m-%d}")


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    p = argparse.ArgumentParser(prog="python -m src.ops.audit")
    p.add_argument("--only", default="")
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args(argv)
    sections = run([x for x in a.only.split(",") if x] or None, a.dry_run)
    if a.dry_run:
        for s in sections:
            print(f"== {s.name}: {s.summary}")
            for x in s.problems:
                print(f"   - {x}")
        return 0
    try:
        report(sections)
        from src import notify
        notify.flush()
    except Exception:  # noqa: BLE001
        log.exception("audit report failed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
