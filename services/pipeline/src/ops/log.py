"""Write to ops_logs, the 7-day operations log (data/schemas/41_ops_logs.sql).

Every workflow step and audit check records what it did here. Errors with a
fingerprint are what the AI auto-fix (src.ops.autofix) works from. Writing
never raises: logging must not break the job it describes.

CLI (for workflows):
  python -m src.ops.log write --source ci.yml --job web --level error --message "..." [--details '{}'] [--fingerprint K] [--run-url U]
  python -m src.ops.log purge          # drop rows older than 7 days (pg_cron also does this)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import logging
import re
import sys
from typing import Any

log = logging.getLogger("ops.log")
KEEP_DAYS = 7


def fingerprint(source: str, message: str) -> str:
    """Stable id for 'the same problem': numbers, ids and timestamps removed."""
    norm = re.sub(r"[0-9a-f]{8}-[0-9a-f-]{27}|\d+(\.\d+)?", "#", message.lower())
    return f"{source}:" + hashlib.sha1(norm.encode()).hexdigest()[:12]


def write(source: str, job: str | None, message: str, *, level: str = "info", details: dict[str, Any] | None = None,
          fingerprint: str | None = None, run_url: str | None = None) -> None:
    try:
        from src.db.pool import cursor

        with cursor() as cur:
            cur.execute(
                """INSERT INTO ops_logs (level, source, job, message, details, fingerprint, run_url)
                   VALUES (%s, %s, %s, %s, %s::jsonb, %s, %s)""",
                (level, source, job, message[:4000], json.dumps(details or {}, default=str), fingerprint, run_url or None),
            )
    except Exception as exc:  # noqa: BLE001
        log.warning("ops log write failed (%s): %s %s", type(exc).__name__, source, message[:200])


def purge() -> int:
    from src.db.pool import cursor

    with cursor() as cur:
        cur.execute("DELETE FROM ops_logs WHERE ts < now() - make_interval(days => %s)", (KEEP_DAYS,))
        return cur.rowcount


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    p = argparse.ArgumentParser(prog="python -m src.ops.log")
    sub = p.add_subparsers(dest="cmd", required=True)
    w = sub.add_parser("write")
    w.add_argument("--source", required=True)
    w.add_argument("--job")
    w.add_argument("--level", default="info", choices=["debug", "info", "warning", "error", "critical"])
    w.add_argument("--message", required=True)
    w.add_argument("--details", default="{}")
    w.add_argument("--fingerprint")
    w.add_argument("--run-url")
    sub.add_parser("purge")
    a = p.parse_args(argv)
    if a.cmd == "write":
        try:
            details = json.loads(a.details or "{}")
        except json.JSONDecodeError:
            details = {"raw": a.details[:2000]}
        fp = a.fingerprint or (fingerprint(a.source, a.message) if a.level in ("error", "critical") else None)
        write(a.source, a.job, a.message, level=a.level, details=details, fingerprint=fp, run_url=a.run_url)
    else:
        try:
            log.info("purged %d rows older than %d days", purge(), KEEP_DAYS)
        except Exception:  # noqa: BLE001
            log.exception("purge failed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
