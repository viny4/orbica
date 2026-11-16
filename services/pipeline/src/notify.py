"""The one place Orbica talks to its operator: the activity_events outbox.

Producers record events (database triggers, CI, the sync workflow); `flush`
delivers every unsent one to Telegram and marks it sent. Delivery failures
are recorded on the row and retried on the next flush (up to MAX_ATTEMPTS),
so a Telegram outage delays messages instead of losing them. Each event has
a dedupe_key, so the same fact is never recorded or reported twice.

Messages answer: what happened, when, to what, where the data came from,
the previous and new value, and what it means for Orbica. Bursts of routine
events are folded into one digest so the chat stays readable.

Run:
  python -m src.notify flush
  python -m src.notify emit --kind code.push --title "..." --details '{"..."}' [--severity info] [--key K]

Env: POSTGRES_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (see src.clients.telegram).
Never put secrets in an event: details are sent to Telegram as written.
"""
from __future__ import annotations

import argparse
import json
import logging
import sys
from datetime import datetime, timezone
from typing import Any

from src.clients import telegram

log = logging.getLogger("notify")

MAX_ATTEMPTS = 6
DIGEST_OVER = 8  # more routine events than this in one flush → one digest message
ICON = {"info": "ℹ️", "notice": "🔵", "warning": "🟠", "critical": "🔴"}
SITE = "https://orbica.space"


def _dt(v: Any) -> datetime | None:
    if v is None or v == "":
        return None
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None


def fmt_time(v: Any) -> str:
    """'Tue 18 Nov 2026, 03:14 UTC · 08:44 IST' (the operator reads IST)."""
    d = _dt(v)
    if not d:
        return "unknown"
    utc = d.astimezone(timezone.utc)
    ist = d.astimezone(timezone.utc).timestamp() + 5.5 * 3600
    ist_s = datetime.fromtimestamp(ist, tz=timezone.utc).strftime("%H:%M")
    return f"{utc:%a %d %b %Y, %H:%M} UTC · {ist_s} IST"


def _moved(minutes: float) -> str:
    m = abs(int(minutes))
    when = "later" if minutes > 0 else "earlier"
    if m >= 1440:
        return f"{m / 1440:.1f} days {when}"
    if m >= 60:
        return f"{m // 60} h {m % 60} min {when}"
    return f"{m} min {when}"


def format_event(e: dict[str, Any]) -> str:
    """One event as a readable Telegram message."""
    d = e.get("details") or {}
    kind = e["kind"]
    icon = ICON.get(e.get("severity", "info"), "ℹ️")
    title = e.get("title") or kind
    link = f"\n{SITE}/launches/{e['entity_id']}" if e.get("entity_type") == "launch" and e.get("entity_id") else ""

    if kind == "launch.time_changed":
        return (
            f"{icon} LAUNCH TIME CHANGED\n\n{title}\n"
            f"Previous: {fmt_time(d.get('previous_time'))}\n"
            f"Now: {fmt_time(d.get('new_time'))}\n"
            f"Change: {_moved(float(d.get('moved_minutes') or 0))}\n"
            f"Status: {d.get('status') or 'unknown'}\n"
            f"Source: {e.get('source') or 'unknown'}\n"
            f"Impact: countdowns, the launch page and the upcoming list now show the new time.{link}"
        )
    if kind == "launch.status_changed":
        return (
            f"{icon} LAUNCH STATUS CHANGED\n\n{title}\n"
            f"Previous: {d.get('previous_status') or 'none'}\n"
            f"Now: {d.get('new_status')}\n"
            f"Launch time: {fmt_time(d.get('new_time'))}\n"
            f"Source: {e.get('source') or 'unknown'}{link}"
        )
    if kind == "launch.new":
        window = ""
        if d.get("window_start") and d.get("window_end") and d.get("window_start") != d.get("window_end"):
            window = f"\nWindow: {fmt_time(d.get('window_start'))} → {fmt_time(d.get('window_end'))}"
        return (
            f"{icon} NEW LAUNCH ON THE SCHEDULE\n\n{title}\n"
            f"Time: {fmt_time(d.get('new_time'))}{window}\n"
            f"Status: {d.get('status') or 'unknown'}"
            + (f"\nMission: {d['mission_type']}" if d.get("mission_type") else "")
            + f"\nSource: {e.get('source') or 'unknown'}{link}"
        )
    if kind == "code.push":
        lines = [f"{icon} PROJECT UPDATE", "", f"Repository: {d.get('repo', 'orbica')}", f"Branch: {d.get('branch', 'main')}"]
        commits = d.get("commits") or []
        lines.append(f"Commits: {len(commits)}")
        lines += [f"• {c}" for c in commits[:8]]
        if len(commits) > 8:
            lines.append(f"• … and {len(commits) - 8} more")
        if d.get("files_changed") is not None:
            lines.append(f"Files changed: {d['files_changed']}")
        if d.get("areas"):
            lines.append(f"Areas: {', '.join(d['areas'])}")
        if d.get("tests"):
            lines.append(f"Tests: {d['tests']}")
        if d.get("url"):
            lines.append(d["url"])
        return "\n".join(lines)
    if kind == "digest.daily":
        return title
    if kind == "db.migration":
        return f"{icon} DATABASE MIGRATION APPLIED\n\nFile: {d.get('file')}\nApplied: {fmt_time(d.get('applied_at'))}"

    # generic: title plus the details as key: value lines
    lines = [f"{icon} {title}"]
    for k, v in d.items():
        if isinstance(v, (list, dict)):
            v = json.dumps(v, default=str)[:300]
        lines.append(f"{k.replace('_', ' ').capitalize()}: {v}")
    if e.get("source"):
        lines.append(f"Source: {e['source']}")
    return "\n".join(lines)


def format_digest(events: list[dict[str, Any]]) -> str:
    """Many routine events at once (e.g. a big schedule refresh): one message."""
    by_kind: dict[str, list[dict[str, Any]]] = {}
    for e in events:
        by_kind.setdefault(e["kind"], []).append(e)
    names = {"launch.new": "New launches", "launch.time_changed": "Launch times moved", "launch.status_changed": "Status changes"}
    lines = [f"🔵 ORBICA DATA UPDATE · {len(events)} changes", ""]
    for kind, evs in by_kind.items():
        lines.append(f"{names.get(kind, kind)} ({len(evs)}):")
        for e in evs[:12]:
            d = e.get("details") or {}
            extra = ""
            if kind == "launch.time_changed":
                extra = f" → {fmt_time(d.get('new_time'))} ({_moved(float(d.get('moved_minutes') or 0))})"
            elif kind == "launch.status_changed":
                extra = f": {d.get('previous_status') or '—'} → {d.get('new_status')}"
            elif kind == "launch.new":
                extra = f" · {fmt_time(d.get('new_time'))}"
            lines.append(f"• {e.get('title')}{extra}")
        if len(evs) > 12:
            lines.append(f"• … and {len(evs) - 12} more")
        lines.append("")
    lines.append("Source: Launch Library 2")
    return "\n".join(lines).strip()


def plan_messages(events: list[dict[str, Any]]) -> list[tuple[list[int], str]]:
    """Group unsent events into messages: warnings/critical and non-launch
    events always alone; routine launch events alone, or as one digest when
    there are many."""
    alone = [e for e in events if e.get("severity") in ("warning", "critical") or not e["kind"].startswith("launch.")]
    routine = [e for e in events if e not in alone]
    out = [([e["id"]], format_event(e)) for e in alone]
    if len(routine) > DIGEST_OVER:
        out.append(([e["id"] for e in routine], format_digest(routine)))
    else:
        out += [([e["id"]], format_event(e)) for e in routine]
    return out


def emit(kind: str, title: str, details: dict[str, Any] | None = None, *, severity: str = "info", entity_type: str | None = None,
         entity_id: str | None = None, source: str | None = None, key: str | None = None) -> None:
    """Record an event (idempotent per key)."""
    from src.db.pool import cursor

    with cursor() as cur:
        cur.execute(
            """INSERT INTO activity_events (kind, severity, entity_type, entity_id, title, details, source, dedupe_key)
               VALUES (%s, %s, %s, %s, %s, %s::jsonb, %s, %s) ON CONFLICT (dedupe_key) DO NOTHING""",
            (kind, severity, entity_type, entity_id, title, json.dumps(details or {}, default=str), source, key),
        )


def flush(limit: int = 200) -> int:
    """Deliver unsent events. Returns how many were delivered."""
    if not telegram.configured():
        log.info("telegram not configured: events stay queued")
        return 0
    from src.db.pool import cursor

    with cursor() as cur:
        cur.execute(
            """SELECT id, kind, severity, entity_type, entity_id, title, details, source
                 FROM activity_events
                WHERE sent_at IS NULL AND attempts < %s
                ORDER BY created_at LIMIT %s""",
            (MAX_ATTEMPTS, limit),
        )
        events = [dict(r) for r in cur.fetchall()]
    sent = 0
    for ids, text in plan_messages(events):
        ok = telegram.send(text)
        with cursor() as cur:
            if ok:
                cur.execute("UPDATE activity_events SET sent_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = ANY(%s)", (ids,))
                sent += len(ids)
            else:
                cur.execute("UPDATE activity_events SET attempts = attempts + 1, last_error = 'telegram send failed' WHERE id = ANY(%s)", (ids,))
    log.info("delivered %d of %d queued events", sent, len(events))
    return sent


def sync_summary(started_at: str, status: str, run_url: str = "", run_id: str = "") -> None:
    """Record one event for a finished sync run: each job and what it changed."""
    from src.db.pool import cursor

    with cursor() as cur:
        cur.execute(
            """SELECT job_name, status, coalesce(records_added, 0) AS added, coalesce(records_updated, 0) AS updated
                 FROM sync_logs WHERE timestamp >= %s::timestamptz ORDER BY timestamp""",
            (started_at,),
        )
        rows = cur.fetchall()
    failed = [r["job_name"] for r in rows if r["status"] == "failure"]
    ok = status == "success" and not failed
    jobs = [f"{'✓' if r['status'] != 'failure' else '✗'} {r['job_name']}: +{r['added']} new, {r['updated']} updated" for r in rows]
    emit(
        "sync.run",
        "✅ Data sync finished" if ok else "🔴 Data sync finished with problems",
        {"status": "success" if ok else "failure", "jobs": len(rows), "failed": ", ".join(failed) or "none", "steps": "\n" + "\n".join(jobs[:25]), "run": run_url},
        severity="info" if ok else "critical",
        source="GitHub Actions · sync.yml",
        key=f"sync.run:{run_id}" if run_id else None,
    )


def build_digest(sats: list[dict[str, Any]], articles: list[dict[str, Any]], done: list[dict[str, Any]], soon: list[dict[str, Any]], day: str) -> str:
    """The daily digest text: what was added in the last 24 h and what's next."""
    lines = [f"🗞 ORBICA DAILY DIGEST · {day}", ""]
    lines.append(f"🛰 New satellites catalogued: {len(sats)}")
    by_purpose: dict[str, int] = {}
    for r in sats:
        by_purpose[r.get("purpose") or "unknown purpose"] = by_purpose.get(r.get("purpose") or "unknown purpose", 0) + 1
    if by_purpose:
        lines.append("   " + " · ".join(f"{k} {v}" for k, v in sorted(by_purpose.items(), key=lambda kv: -kv[1])[:5]))
        named = [r["name"] for r in sats if r.get("name") and not str(r["name"]).upper().startswith(("STARLINK", "ONEWEB", "KUIPER"))][:6]
        if named:
            lines.append("   e.g. " + ", ".join(named))
    lines.append("")
    lines.append(f"📰 New articles collected: {len(articles)}")
    sites: dict[str, int] = {}
    for a in articles:
        sites[a.get("news_site") or "unknown"] = sites.get(a.get("news_site") or "unknown", 0) + 1
    if sites:
        lines.append("   from " + ", ".join(f"{k} ({v})" for k, v in sorted(sites.items(), key=lambda kv: -kv[1])[:6]))
    for a in articles[:5]:
        lines.append(f"   • {a['title']} ({a.get('news_site') or 'unknown'})")
    lines.append("")
    lines.append(f"🚀 Launches in the last 24 h: {len(done)}")
    for r in done[:8]:
        lines.append(f"   • {r['name']}: {r.get('outcome') or 'unknown'}")
    lines.append(f"⏭ Next 24 h: {len(soon)} scheduled")
    for r in soon[:8]:
        lines.append(f"   • {r['name']} · {fmt_time(r['launch_time'])}")
    lines.append("")
    lines.append(f"Sources: CelesTrak / Space-Track, Spaceflight News API, Launch Library 2 · {SITE}")
    return "\n".join(lines)


def daily_digest() -> None:
    """Record today's digest event (once per day, by key)."""
    from src.db.pool import cursor

    with cursor() as cur:
        cur.execute("SELECT name, purpose FROM satellites WHERE created_at > now() - interval '24 hours' ORDER BY created_at DESC")
        sats = [dict(r) for r in cur.fetchall()]
        cur.execute("SELECT title, news_site FROM articles WHERE created_at > now() - interval '24 hours' ORDER BY published_at DESC NULLS LAST")
        articles = [dict(r) for r in cur.fetchall()]
        cur.execute("SELECT name, outcome FROM launch_events WHERE launch_time BETWEEN now() - interval '24 hours' AND now() ORDER BY launch_time")
        done = [dict(r) for r in cur.fetchall()]
        cur.execute("SELECT name, launch_time FROM launch_events WHERE launch_time BETWEEN now() AND now() + interval '24 hours' ORDER BY launch_time")
        soon = [dict(r) for r in cur.fetchall()]
    day = datetime.now(timezone.utc).strftime("%a %d %b %Y")
    emit("digest.daily", build_digest(sats, articles, done, soon, day), {}, source="Orbica database",
         key=f"digest.daily:{datetime.now(timezone.utc):%Y-%m-%d}")


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    p = argparse.ArgumentParser(prog="python -m src.notify")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("flush")
    e = sub.add_parser("emit")
    e.add_argument("--kind", required=True)
    e.add_argument("--title", required=True)
    e.add_argument("--details", default="{}")
    e.add_argument("--severity", default="info", choices=list(ICON))
    e.add_argument("--entity-type")
    e.add_argument("--entity-id")
    e.add_argument("--source")
    e.add_argument("--key")
    sub.add_parser("daily-digest")
    sm = sub.add_parser("sync-summary")
    sm.add_argument("--started-at", required=True)
    sm.add_argument("--status", default="success")
    sm.add_argument("--run-url", default="")
    sm.add_argument("--run-id", default="")
    a = p.parse_args(argv)
    try:
        if a.cmd == "daily-digest":
            daily_digest()
        if a.cmd == "sync-summary":
            sync_summary(a.started_at, a.status, a.run_url, a.run_id)
        if a.cmd == "emit":
            emit(a.kind, a.title, json.loads(a.details), severity=a.severity, entity_type=a.entity_type, entity_id=a.entity_id, source=a.source, key=a.key)
        flush()
    except Exception:  # noqa: BLE001 - notifying must never fail the job it reports on
        log.exception("notify failed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
