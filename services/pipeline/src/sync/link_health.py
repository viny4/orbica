"""Weekly link health: find images that went dead and data sources that went
quiet, fix what can be fixed, and report on Telegram.

1. Checks a rotating random sample of image URLs (rockets, agency logos,
   satellites, launches, recent articles). Only a definite 404/410 counts as
   dead; timeouts, 403s and 5xx are "unreachable" and left alone, since they
   are usually temporary or bot blocking.
2. Dead images are cleared, so pages show the clean fallback, and for rockets
   and agencies the provenance row is removed so the image job
   (src.seed.images) looks for a replacement on the next sync.
3. Checks that every key sync job has succeeded recently.
4. Records one health.weekly event (delivered via src.notify).

Run:  python -m src.sync.link_health [--per-table N] [--dry-run]
"""
from __future__ import annotations

import argparse
import logging
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import httpx

log = logging.getLogger("link_health")
HEADERS = {"User-Agent": "OrbicaBot/1.0 (https://orbica.space; link health check)"}

# (label, table, column, extra filter)
TARGETS = [
    ("rocket photos", "rocket_vehicles", "image_url", ""),
    ("agency logos", "agencies", "logo_url", ""),
    ("satellite photos", "satellites", "image_url", ""),
    ("launch images", "launch_events", "image_url", "AND launch_time > now() - interval '2 years'"),
    ("article images", "articles", "image_url", "AND published_at > now() - interval '90 days'"),
]
# job → hours without a success before it's flagged (sync runs every 6 h)
FRESHNESS = {"launches": 18, "tle-active": 18, "news": 30, "kp-forecast": 30, "space-track": 48, "ll2-extras": 48}


def check(url: str) -> str:
    """'ok', 'dead' (404/410) or 'unreachable'."""
    try:
        with httpx.Client(headers=HEADERS, timeout=12, follow_redirects=True) as c:
            r = c.head(url)
            if r.status_code in (405, 403, 400) or r.status_code >= 500:
                r = c.get(url, headers={**HEADERS, "Range": "bytes=0-0"})
            if r.status_code in (404, 410):
                return "dead"
            return "ok" if r.status_code < 400 else "unreachable"
    except httpx.HTTPError:
        return "unreachable"


def freshness() -> list[str]:
    from src.db.pool import cursor

    with cursor() as cur:
        cur.execute("SELECT job_name, max(timestamp) AS t FROM sync_logs WHERE status = 'success' GROUP BY 1")
        last = {r["job_name"]: r["t"] for r in cur.fetchall()}
    now = datetime.now(timezone.utc)
    out = []
    for job, hours in FRESHNESS.items():
        t = last.get(job)
        if t is None:
            out.append(f"{job}: never succeeded")
        elif (now - t).total_seconds() > hours * 3600:
            out.append(f"{job}: last success {int((now - t).total_seconds() // 3600)} h ago")
    return out


def run(per_table: int = 400, dry_run: bool = False) -> dict:
    from src.db.pool import cursor
    from src import notify

    summary: dict[str, dict[str, int]] = {}
    cleared = 0
    for label, table, col, extra in TARGETS:
        with cursor() as cur:
            cur.execute(f"SELECT id, {col} AS url FROM {table} WHERE {col} LIKE 'http%%' {extra} ORDER BY random() LIMIT %s", (per_table,))
            rows = cur.fetchall()
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda r: check(r["url"]), rows))
        dead = [r for r, s in zip(rows, results) if s == "dead"]
        summary[label] = {"checked": len(rows), "dead": len(dead), "unreachable": results.count("unreachable")}
        if dead and not dry_run:
            with cursor() as cur:
                cur.execute("SET LOCAL orbica.allow_clear = 'on'")
                ids = [r["id"] for r in dead]
                cur.execute(f"UPDATE {table} SET {col} = NULL WHERE id = ANY(%s)", (ids,))
                if table in ("rocket_vehicles", "agencies"):
                    cur.execute("DELETE FROM entity_images WHERE entity_id = ANY(%s)", (ids,))
            cleared += len(dead)
        log.info("%s: %s", label, summary[label])

    stale = freshness()
    dead_total = sum(v["dead"] for v in summary.values())
    lines = [f"{k}: {v['checked']} checked, {v['dead']} dead" + (f", {v['unreachable']} unreachable" if v["unreachable"] else "") for k, v in summary.items()]
    details = {
        "images": "\n" + "\n".join(lines),
        "dead_images_cleared": cleared,
        "note": "cleared images show the clean fallback; rockets and agencies get re-searched on the next sync",
        "stale_sources": ("\n" + "\n".join(stale)) if stale else "none: every source updated on time",
    }
    bad = bool(stale) or dead_total > 20
    title = ("🟠 Weekly link health: needs attention" if bad else "✅ Weekly link health: all good")
    if not dry_run:
        notify.emit("health.weekly", title, details, severity="warning" if bad else "info", source="link-health job",
                    key=f"health.weekly:{datetime.now(timezone.utc):%Y-%W}")
        notify.flush()
    else:
        log.info("%s %s", title, details)
    return details


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    p = argparse.ArgumentParser(prog="python -m src.sync.link_health")
    p.add_argument("--per-table", type=int, default=400)
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args(argv)
    try:
        run(a.per_table, a.dry_run)
    except Exception:  # noqa: BLE001 - report, don't crash the workflow silently
        log.exception("link health failed")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
