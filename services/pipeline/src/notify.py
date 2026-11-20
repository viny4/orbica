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
RULE = "━━━━━━━━━━━━━━"
esc = telegram.esc

# A message: Telegram HTML text plus (label, url) link buttons.
Msg = tuple[str, list[tuple[str, str]]]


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


def card(icon: str, heading: str, subject: str | None, rows: list[tuple[str, Any]], *,
         body: list[str] | None = None, source: str | None = None) -> str:
    """The shared message layout: heading, subject, aligned facts, free lines, source."""
    out = [f"{icon} <b>{esc(heading.upper())}</b>"]
    if subject:
        out.append(f"<b>{esc(subject)}</b>")
    out.append(RULE)
    out += [f"▸ <b>{esc(k)}:</b> {esc(v)}" for k, v in rows if v not in (None, "")]
    if body:
        out.append("")
        out += body
    if source:
        out += ["", f"<i>Source: {esc(source)}</i>"]
    return "\n".join(out)


def _launch_button(e: dict[str, Any]) -> list[tuple[str, str]]:
    if e.get("entity_type") == "launch" and e.get("entity_id"):
        return [("🚀 Open launch", f"{SITE}/launches/{e['entity_id']}")]
    return []


def format_event(e: dict[str, Any]) -> Msg:
    """One event as a Telegram HTML message with buttons."""
    d = e.get("details") or {}
    kind = e["kind"]
    sev = e.get("severity", "info")
    icon = ICON.get(sev, "ℹ️")
    title = e.get("title") or kind
    src = e.get("source")
    btn = _launch_button(e)

    if kind == "launch.time_changed":
        return card("🕒", "Launch time changed", title, [
            ("Previous", fmt_time(d.get("previous_time"))),
            ("Now", fmt_time(d.get("new_time"))),
            ("Change", _moved(float(d.get("moved_minutes") or 0))),
            ("Status", d.get("status") or "unknown"),
        ], body=["<i>Countdowns, the launch page and the upcoming list now show the new time.</i>"], source=src or "unknown"), btn
    if kind == "launch.status_changed":
        new = str(d.get("new_status") or "")
        ic = {"success": "✅", "failure": "💥", "partial_failure": "⚠️"}.get(new.lower(), "🔄")
        return card(ic, "Launch status changed", title, [
            ("Previous", d.get("previous_status") or "none"),
            ("Now", new),
            ("Launch time", fmt_time(d.get("new_time"))),
        ], source=src or "unknown"), btn
    if kind == "launch.new":
        window = None
        if d.get("window_start") and d.get("window_end") and d.get("window_start") != d.get("window_end"):
            window = f"{fmt_time(d.get('window_start'))} → {fmt_time(d.get('window_end'))}"
        return card("🆕", "New launch on the schedule", title, [
            ("Time", fmt_time(d.get("new_time"))), ("Window", window),
            ("Status", d.get("status") or "unknown"), ("Mission", d.get("mission_type")),
        ], source=src or "unknown"), btn
    if kind == "launch.webcast":
        return card("📺", "Webcast is up", title, [("Launch time", fmt_time(d.get("launch_time")))], source=src), \
            btn + [("▶️ Watch", d.get("video_url") or "")]
    if kind == "code.push":
        commits = d.get("commits") or []
        body = [f"• <code>{esc(c)}</code>" for c in commits[:8]]
        if len(commits) > 8:
            body.append(f"• … and {len(commits) - 8} more")
        return card("🛠", "Project update", None, [
            ("Repository", d.get("repo", "orbica")), ("Branch", d.get("branch", "main")),
            ("Commits", len(commits)), ("Files changed", d.get("files_changed")),
            ("Areas", ", ".join(d.get("areas") or [])), ("Tests", d.get("tests")),
        ], body=body), [("🔗 View on GitHub", d.get("url") or "")]
    if kind == "digest.daily":
        return title, [("🌍 Open Orbica", SITE)]
    if kind == "db.migration":
        return card("🗄", "Database migration applied", d.get("file"), [("Applied", fmt_time(d.get("applied_at")))]), []
    if kind == "sync.run":
        steps = d.get("step_list") or []
        body = [f"{'✅' if s.get('ok') else '❌'} <code>{esc(s.get('job'))}</code>  +{s.get('added', 0)} new · {s.get('updated', 0)} upd"
                for s in steps[:25]]
        if not steps and d.get("steps"):  # rows queued before the HTML format
            body = [esc(d["steps"]).strip()]
        return card("✅" if d.get("status") == "success" else "🔴", title, None, [
            ("Jobs", d.get("jobs")), ("Failed", d.get("failed")), ("Duration", d.get("duration")),
            ("Added", d.get("total_added")), ("Updated", d.get("total_updated")),
        ], body=body, source=src), [("📋 Run log", d.get("run") or "")]
    if kind == "audit.report":
        body = []
        for section in d.get("sections") or []:
            ok = not section.get("problems")
            body.append(f"{'✅' if ok else '⚠️'} <b>{esc(section.get('name'))}</b>  <i>{esc(section.get('summary', ''))}</i>")
            body += [f"   • {esc(p)}" for p in (section.get("problems") or [])[:6]]
            if len(section.get("problems") or []) > 6:
                body.append(f"   • … and {len(section['problems']) - 6} more")
        return card(icon, title, None, [("Checks", d.get("checks")), ("Problems", d.get("problem_count"))],
                    body=body, source=src), [("📋 Run log", d.get("run") or ""), ("🛰 Tracker", f"{SITE}/track")]
    if kind == "autofix.pr":
        return card("🤖", "AI fix ready for review", title, [
            ("Problem", d.get("problem")), ("Seen", d.get("seen")), ("Files", ", ".join(d.get("files") or [])),
            ("Tests", d.get("tests")),
        ], body=["<i>Nothing merges on its own: review the diff, then merge or close.</i>"], source=src), \
            [("🔍 Review PR", d.get("pr_url") or "")]
    if kind.startswith("deploy.") or kind.startswith("ci.") or kind.startswith("backup."):
        rows = [(k.replace("_", " ").capitalize(), v) for k, v in d.items() if k not in ("url", "run") and not isinstance(v, (list, dict))]
        return card(icon if sev != "info" else "✅", title, None, rows, source=src), \
            [("📋 Details", d.get("url") or d.get("run") or "")]

    # generic: title plus the details as key: value rows
    rows = []
    for k, v in d.items():
        if isinstance(v, (list, dict)):
            v = json.dumps(v, default=str)[:300]
        rows.append((k.replace("_", " ").capitalize(), v))
    return card(icon, title, None, rows, source=src), btn


def format_digest(events: list[dict[str, Any]]) -> Msg:
    """Many routine events at once (e.g. a big schedule refresh): one message."""
    by_kind: dict[str, list[dict[str, Any]]] = {}
    for e in events:
        by_kind.setdefault(e["kind"], []).append(e)
    names = {"launch.new": "🆕 New launches", "launch.time_changed": "🕒 Launch times moved",
             "launch.status_changed": "🔄 Status changes", "launch.webcast": "📺 Webcasts"}
    lines = [f"🔵 <b>ORBICA DATA UPDATE · {len(events)} changes</b>", RULE]
    for kind, evs in by_kind.items():
        lines.append(f"<b>{esc(names.get(kind, kind))} ({len(evs)})</b>")
        for e in evs[:12]:
            d = e.get("details") or {}
            extra = ""
            if kind == "launch.time_changed":
                extra = f" → {fmt_time(d.get('new_time'))} ({_moved(float(d.get('moved_minutes') or 0))})"
            elif kind == "launch.status_changed":
                extra = f": {d.get('previous_status') or '—'} → {d.get('new_status')}"
            elif kind == "launch.new":
                extra = f" · {fmt_time(d.get('new_time'))}"
            name = esc(e.get("title"))
            if e.get("entity_type") == "launch" and e.get("entity_id"):
                name = f'<a href="{SITE}/launches/{esc(e["entity_id"])}">{name}</a>'
            lines.append(f"• {name}{esc(extra)}")
        if len(evs) > 12:
            lines.append(f"• … and {len(evs) - 12} more")
        lines.append("")
    lines.append("<i>Source: Launch Library 2</i>")
    return "\n".join(lines).strip(), [("📅 Upcoming launches", f"{SITE}/upcoming")]


def plan_messages(events: list[dict[str, Any]]) -> list[tuple[list[int], Msg]]:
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
    for ids, (text, buttons) in plan_messages(events):
        ok = telegram.send(text, parse_html=True, buttons=buttons)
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
            """SELECT job_name, status, coalesce(records_added, 0) AS added, coalesce(records_updated, 0) AS updated, timestamp
                 FROM sync_logs WHERE timestamp >= %s::timestamptz ORDER BY timestamp""",
            (started_at,),
        )
        rows = cur.fetchall()
    failed = [r["job_name"] for r in rows if r["status"] == "failure"]
    ok = status == "success" and not failed
    start = _dt(started_at)
    duration = None
    if start:
        mins = (datetime.now(timezone.utc) - start).total_seconds() / 60
        duration = f"{mins:.0f} min"
    steps = [{"job": r["job_name"], "ok": r["status"] != "failure", "added": r["added"], "updated": r["updated"]} for r in rows]
    emit(
        "sync.run",
        "Data sync finished" if ok else "Data sync finished with problems",
        {"status": "success" if ok else "failure", "jobs": len(rows), "failed": ", ".join(failed) or "none",
         "duration": duration, "total_added": f"{sum(r['added'] for r in rows):,}", "total_updated": f"{sum(r['updated'] for r in rows):,}",
         "step_list": steps, "run": run_url},
        severity="info" if ok else "critical",
        source="GitHub Actions · sync.yml",
        key=f"sync.run:{run_id}" if run_id else None,
    )
    try:  # mirror into the 7-day ops log
        from src.ops import log as opslog
        opslog.write("sync.yml", "sync-run", f"sync {'ok' if ok else 'failed'}: {len(rows)} jobs, failed: {', '.join(failed) or 'none'}",
                     level="info" if ok else "error", details={"steps": steps}, run_url=run_url,
                     fingerprint=None if ok else "sync:" + ",".join(sorted(failed)))
    except Exception:  # noqa: BLE001
        log.exception("ops log write failed")


def build_digest(sats: list[dict[str, Any]], articles: list[dict[str, Any]], done: list[dict[str, Any]], soon: list[dict[str, Any]], day: str,
                 ops: dict[str, Any] | None = None) -> str:
    """The daily digest (Telegram HTML): what was added in the last 24 h and what's next."""
    lines = [f"🗞 <b>ORBICA DAILY DIGEST</b>", f"<i>{esc(day)}</i>", RULE]
    lines.append(f"🛰 <b>New satellites catalogued: {len(sats)}</b>")
    by_purpose: dict[str, int] = {}
    for r in sats:
        by_purpose[r.get("purpose") or "unknown purpose"] = by_purpose.get(r.get("purpose") or "unknown purpose", 0) + 1
    if by_purpose:
        lines.append("   " + esc(" · ".join(f"{k} {v}" for k, v in sorted(by_purpose.items(), key=lambda kv: -kv[1])[:5])))
        named = [r["name"] for r in sats if r.get("name") and not str(r["name"]).upper().startswith(("STARLINK", "ONEWEB", "KUIPER"))][:6]
        if named:
            lines.append("   e.g. " + esc(", ".join(named)))
    lines.append("")
    lines.append(f"📰 <b>New articles collected: {len(articles)}</b>")
    sites: dict[str, int] = {}
    for a in articles:
        sites[a.get("news_site") or "unknown"] = sites.get(a.get("news_site") or "unknown", 0) + 1
    if sites:
        lines.append("   from " + esc(", ".join(f"{k} ({v})" for k, v in sorted(sites.items(), key=lambda kv: -kv[1])[:6])))
    for a in articles[:5]:
        lines.append(f"   • {esc(a['title'])} ({esc(a.get('news_site') or 'unknown')})")
    lines.append("")
    lines.append(f"🚀 <b>Launches in the last 24 h: {len(done)}</b>")
    for r in done[:8]:
        lines.append(f"   • {esc(r['name'])}: {esc(r.get('outcome') or 'unknown')}")
    lines.append(f"⏭ <b>Next 24 h: {len(soon)} scheduled</b>")
    for r in soon[:8]:
        lines.append(f"   • {esc(r['name'])} · {esc(fmt_time(r['launch_time']))}")
    if ops:
        lines += ["", "⚙️ <b>Operations (24 h)</b>",
                  f"   Log lines: {ops.get('logs', 0):,} · errors: {ops.get('errors', 0)} · warnings: {ops.get('warnings', 0)}",
                  f"   Backups: {esc(ops.get('backup') or 'no record')} · open AI fix PRs: {ops.get('fix_prs', 0)}"]
    lines.append("")
    lines.append("<i>Sources: CelesTrak / Space-Track, Spaceflight News API, Launch Library 2</i>")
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
        ops = None
        cur.execute("SELECT to_regclass('ops_logs') IS NOT NULL AS ok")
        if cur.fetchone()["ok"]:
            cur.execute("""SELECT count(*) AS logs,
                                  count(*) FILTER (WHERE level IN ('error','critical')) AS errors,
                                  count(*) FILTER (WHERE level = 'warning') AS warnings,
                                  count(DISTINCT fix_pr_url) AS fix_prs,
                                  (SELECT message FROM ops_logs WHERE source = 'backup.yml' ORDER BY ts DESC LIMIT 1) AS backup
                             FROM ops_logs WHERE ts > now() - interval '24 hours'""")
            ops = dict(cur.fetchone())
    day = datetime.now(timezone.utc).strftime("%a %d %b %Y")
    emit("digest.daily", build_digest(sats, articles, done, soon, day, ops), {}, source="Orbica database",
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
