"""After a sync, tell the operator on Telegram if anything went wrong.

Runs as the last step of the sync workflow (always, even if earlier steps
failed). It reads the sync_logs rows this run wrote and sends one message when:
  - any job recorded "failure" (data-health problems are listed in full), or
  - the workflow failed but left no failure rows (it crashed before logging).
When the previous run had failures and this one is clean, it sends a short
"recovered" note, so a silent chat really means "all good".

Env:
  POSTGRES_URL                         database with sync_logs
  SYNC_STARTED_AT                      ISO time the workflow started
  JOB_STATUS                           ${{ job.status }} of the earlier steps
  RUN_URL                              link to this Actions run
  TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID see src.clients.telegram

Run:  python -m src.sync.alert
"""
from __future__ import annotations

import logging
import os
import sys
from dataclasses import dataclass, field

from src.clients import telegram

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("sync.alert")


@dataclass
class RunReport:
    failed_jobs: dict[str, str] = field(default_factory=dict)  # job -> short reason
    health_problems: list[str] = field(default_factory=list)
    jobs_logged: int = 0
    workflow_failed: bool = False
    previous_run_failed: bool = False


def build_message(report: RunReport, run_url: str = "") -> str | None:
    """The Telegram text for this run, or None when nothing needs saying."""
    link = f"\n\n{run_url}" if run_url else ""

    if report.failed_jobs or report.health_problems:
        lines = ["🔴 Orbica sync: problems in this run"]
        for job, reason in sorted(report.failed_jobs.items()):
            if job == "data-health":
                continue  # listed below, one line per problem
            lines.append(f"• {job}: {reason}" if reason else f"• {job}")
        if report.health_problems:
            lines.append("")
            lines.append("Data health:")
            lines.extend(f"• {p}" for p in report.health_problems)
        return "\n".join(lines) + link

    if report.workflow_failed:
        what = "before writing any logs" if report.jobs_logged == 0 else "outside the logged jobs"
        return f"🔴 Orbica sync: the workflow failed {what}. Check the run log.{link}"

    if report.previous_run_failed:
        return f"✅ Orbica sync recovered: every job in this run succeeded.{link}"

    return None


def _short(reason: str | None, limit: int = 160) -> str:
    reason = " ".join((reason or "").split())
    return reason if len(reason) <= limit else reason[: limit - 1] + "…"


def collect(started_at: str) -> RunReport:
    """Read this run's sync_logs rows (and whether the run before failed)."""
    from src.db.pool import cursor

    report = RunReport()
    with cursor() as cur:
        cur.execute(
            """
            SELECT job_name, status, details
              FROM sync_logs
             WHERE timestamp >= %s::timestamptz
             ORDER BY timestamp
            """,
            (started_at,),
        )
        rows = cur.fetchall()
        report.jobs_logged = len(rows)
        for r in rows:
            if r["status"] != "failure":
                continue
            details = r["details"] or {}
            if r["job_name"] == "data-health":
                report.health_problems = list(details.get("problems") or [])
                if not report.health_problems and details.get("error"):
                    report.health_problems = [f"check could not run: {_short(details['error'])}"]
            report.failed_jobs[r["job_name"]] = _short(details.get("error"))

        # Did the previous run (anything logged before this one started, within
        # a day) have failures? Only used to send the "recovered" note.
        cur.execute(
            """
            SELECT EXISTS (
              SELECT 1 FROM sync_logs
               WHERE status = 'failure'
                 AND timestamp < %s::timestamptz
                 AND timestamp > (
                       SELECT max(timestamp) - INTERVAL '30 minutes' FROM sync_logs
                        WHERE job_name = 'refresh-run' AND timestamp < %s::timestamptz)
            ) AS failed
            """,
            (started_at, started_at),
        )
        report.previous_run_failed = bool(cur.fetchone()["failed"])
    return report


def _to_ops_log(report: RunReport, run_url: str) -> None:
    """Mirror this run's failures into the 7-day ops log (read by the AI auto-fix)."""
    from src.ops import log as opslog

    for job, reason in report.failed_jobs.items():
        if job == "data-health":
            continue
        msg = f"sync job {job} failed: {reason or 'no error recorded'}"
        opslog.write("sync.yml", job, msg, level="error", run_url=run_url,
                     details={"kind": "code", "module": f"services/pipeline/src/sync/refresh.py"},
                     fingerprint=opslog.fingerprint(f"sync.{job}", reason or ""))
    for p in report.health_problems:
        opslog.write("sync.yml", "data-health", p, level="warning", run_url=run_url, details={"kind": "data"},
                     fingerprint=opslog.fingerprint("sync.data-health", p))
    if report.workflow_failed and not report.failed_jobs:
        opslog.write("sync.yml", "workflow", "sync workflow failed outside the logged jobs", level="error",
                     run_url=run_url, fingerprint=opslog.fingerprint("sync.workflow", "failed outside jobs"))


def main() -> int:
    started_at = os.environ.get("SYNC_STARTED_AT", "")
    run_url = os.environ.get("RUN_URL", "")
    workflow_failed = os.environ.get("JOB_STATUS", "success") != "success"

    try:
        report = collect(started_at) if started_at else RunReport()
    except Exception as exc:
        log.exception("could not read sync_logs")
        telegram.send(f"🔴 Orbica sync: could not read sync_logs ({type(exc).__name__}).\n\n{run_url}")
        return 0
    report.workflow_failed = workflow_failed
    _to_ops_log(report, run_url)

    message = build_message(report, run_url)
    if message is None:
        log.info("run clean (%d jobs logged); no alert", report.jobs_logged)
        return 0
    log.info("sending alert:\n%s", message)
    telegram.send(message)
    return 0  # alerting never changes the run's outcome


if __name__ == "__main__":
    sys.exit(main())
