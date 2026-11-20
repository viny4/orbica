"""AI auto-fix: turn recurring code errors from ops_logs into reviewed PRs.

Daily (autofix.yml), for at most MAX_FIXES problems:
  1. pick error fingerprints from the last 7 days that are code problems
     (not data findings, not transient network/rate-limit errors), have no
     PR yet, and weren't attempted in the last ATTEMPT_COOLDOWN_DAYS
  2. gather context: the error, the failed run's log tail, the files the
     traceback / log names
  3. ask Gemini for complete replacement files (JSON), only for those files
  4. run the tests; if they fail, nothing is pushed (the attempt is logged)
  5. push a branch autofix/<id>, open a PR, record it in ops_logs and send
     the PR link to Telegram

Nothing merges on its own. Needs: GEMINI_API_KEY, gh (GH_TOKEN), git, and a
checkout of the repo; run from services/pipeline.

Run: python -m src.ops.autofix [--max 2] [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import httpx

log = logging.getLogger("autofix")

REPO = Path(__file__).resolve().parents[4]
MAX_FIXES = 2
ATTEMPT_COOLDOWN_DAYS = 3
MAX_FILE_LINES = 900
MODEL = os.environ.get("GEMINI_FIX_MODEL") or os.environ.get("GEMINI_MODEL") or "gemini-2.5-flash"
TRANSIENT = re.compile(r"timeout|timed out|429|rate.?limit|too many requests|50[0234]\b|connection (reset|refused|error)|"
                       r"temporar|unreachable|ssl|name resolution|quota", re.I)
PATH_RE = re.compile(r"(?:services|web|data|scripts|\.github)/[\w./\-\[\]()]+\.(?:py|ts|tsx|js|sql|yml|go)|src/[\w./\-]+\.py")
ALLOWED_PREFIXES = ("services/", "web/src/", "scripts/", "data/schemas/")

ROLE = """You are a careful senior engineer fixing a production bug in the Orbica project
(Python data pipeline in services/, Next.js site in web/, Postgres schema in data/).
Make the smallest change that fixes the root cause. Keep the existing style.
Never touch secrets, credentials or workflow permissions. If you can't find a safe fix,
return {"fixable": false, "reason": "..."}.
Otherwise return JSON: {"fixable": true, "title": "<short PR title>", "explanation": "<root cause and fix, 2-5 sentences>",
"files": [{"path": "<repo-relative path from the ones given>", "content": "<the COMPLETE new file>"}]}"""


def sh(*cmd: str, cwd: Path = REPO, check: bool = True, timeout: int = 900) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, cwd=cwd, check=check, capture_output=True, text=True, timeout=timeout)


def candidates(cur, limit: int) -> list[dict[str, Any]]:
    cur.execute(
        """SELECT fingerprint, count(*) AS seen, max(ts) AS last_seen,
                  (array_agg(message ORDER BY ts DESC))[1] AS message,
                  (array_agg(source ORDER BY ts DESC))[1] AS source,
                  (array_agg(job ORDER BY ts DESC))[1] AS job,
                  (array_agg(details ORDER BY ts DESC))[1] AS details,
                  (array_agg(run_url ORDER BY ts DESC))[1] AS run_url
             FROM ops_logs
            WHERE level IN ('error', 'critical') AND fingerprint IS NOT NULL
              AND coalesce(details->>'kind', 'code') <> 'data'
              AND ts > now() - interval '7 days'
            GROUP BY fingerprint
           HAVING bool_and(fix_pr_url IS NULL)
              AND NOT EXISTS (SELECT 1 FROM ops_logs a WHERE a.source = 'autofix' AND a.fingerprint = ops_logs.fingerprint
                                 AND a.ts > now() - make_interval(days => %s))
            ORDER BY count(*) DESC, max(ts) DESC
            LIMIT 20""",
        (ATTEMPT_COOLDOWN_DAYS,),
    )
    out = []
    for r in cur.fetchall():
        r = dict(r)
        if TRANSIENT.search(r["message"] or ""):
            log.info("skip transient: %s", r["message"][:120])
            continue
        out.append(r)
        if len(out) >= limit:
            break
    return out


def run_log_tail(run_url: str | None, lines: int = 150) -> str:
    m = re.search(r"/actions/runs/(\d+)", run_url or "")
    if not m:
        return ""
    try:
        out = sh("gh", "run", "view", m.group(1), "--log-failed", check=False, timeout=120).stdout
        return "\n".join(out.splitlines()[-lines:])
    except Exception as exc:  # noqa: BLE001
        log.warning("gh run view: %s", exc)
        return ""


def _resolve(p: str) -> str | None:
    p = p.strip("./")
    for cand in (p, f"services/pipeline/{p}", f"services/intel/{p}", f"web/{p}"):
        f = REPO / cand
        if f.is_file() and cand.startswith(ALLOWED_PREFIXES):
            return cand
    return None


def context_files(problem: dict[str, Any], log_tail: str) -> list[str]:
    hay = " ".join([problem.get("message") or "", json.dumps(problem.get("details") or {}), log_tail])
    found: list[str] = []
    mod = (problem.get("details") or {}).get("module")
    for p in ([mod] if mod else []) + PATH_RE.findall(hay):
        r = _resolve(p)
        if r and r not in found and "site-packages" not in p:
            found.append(r)
    return found[:4]


def ask_gemini(problem: dict[str, Any], log_tail: str, files: list[str]) -> dict[str, Any] | None:
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        log.info("no GEMINI_API_KEY")
        return None
    parts = [f"Problem (seen {problem['seen']}x in 7 days, source {problem['source']}, job {problem.get('job')}):\n{problem['message']}",
             f"Details: {json.dumps(problem.get('details') or {}, default=str)[:3000]}"]
    if log_tail:
        parts.append(f"Failed run log (tail):\n{log_tail[-12000:]}")
    for f in files:
        text = (REPO / f).read_text(errors="replace")
        if text.count("\n") > MAX_FILE_LINES:
            log.info("%s too long to send whole; skipped", f)
            continue
        parts.append(f"=== FILE {f} ===\n{text}")
    body = {"systemInstruction": {"parts": [{"text": ROLE}]},
            "contents": [{"role": "user", "parts": [{"text": "\n\n".join(parts)}]}],
            "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"}}
    r = httpx.post(f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent",
                   headers={"x-goog-api-key": key}, json=body, timeout=240)
    if r.status_code == 429:
        raise RuntimeError("gemini quota reached")
    if r.status_code >= 400:
        log.warning("gemini %s: %s", r.status_code, r.text[:300])
        return None
    cand = (r.json().get("candidates") or [{}])[0].get("content", {}).get("parts", [])
    try:
        return json.loads("".join(p.get("text", "") for p in cand))
    except json.JSONDecodeError:
        log.warning("gemini returned non-JSON")
        return None


def run_tests(changed: list[str]) -> tuple[bool, str]:
    """Tests for the areas touched. Returns (passed, short summary)."""
    results = []
    if any(c.startswith("services/pipeline/") for c in changed):
        p = sh(sys.executable, "-m", "pytest", "-q", "-x", cwd=REPO / "services/pipeline", check=False)
        results.append(("pipeline pytest", p.returncode == 0, p.stdout[-600:]))
    if any(c.startswith("services/intel/") for c in changed):
        p = sh(sys.executable, "-m", "compileall", "-q", "src", cwd=REPO / "services/intel", check=False)
        results.append(("intel compile", p.returncode == 0, p.stdout[-300:] + p.stderr[-300:]))
    if any(c.startswith("web/") for c in changed) and (REPO / "web/node_modules").is_dir():
        p = sh("npx", "tsc", "--noEmit", "-p", ".", cwd=REPO / "web", check=False)
        results.append(("web typecheck", p.returncode == 0, p.stdout[-600:]))
    py = [c for c in changed if c.endswith(".py")]
    if py:
        p = sh(sys.executable, "-m", "py_compile", *py, check=False)
        results.append(("python compile", p.returncode == 0, p.stderr[-300:]))
    ok = all(r[1] for r in results)
    return ok, ", ".join(f"{n} {'passed' if passed else 'FAILED'}" for n, passed, _ in results) or "no tests for these files"


def fix_one(problem: dict[str, Any], dry_run: bool) -> str | None:
    from src.ops import log as opslog

    fp = problem["fingerprint"]
    branch = "autofix/" + re.sub(r"[^a-z0-9]+", "-", fp.lower()).strip("-")[:60]
    tail = run_log_tail(problem.get("run_url"))
    files = context_files(problem, tail)
    if not files:
        opslog.write("autofix", "skip", f"no source files identified for: {problem['message'][:200]}", fingerprint=fp)
        return None
    ans = ask_gemini(problem, tail, files)
    if not ans or not ans.get("fixable") or not ans.get("files"):
        opslog.write("autofix", "skip", f"no safe fix: {(ans or {}).get('reason', 'no answer')}"[:500], fingerprint=fp)
        return None
    changed = []
    sh("git", "checkout", "-B", branch, "origin/main")
    for f in ans["files"]:
        path = str(f.get("path", ""))
        if path not in files:  # only files we gave it
            log.warning("gemini tried to write %s; ignored", path)
            continue
        (REPO / path).write_text(f.get("content", ""))
        changed.append(path)
    if not changed or not sh("git", "status", "--porcelain").stdout.strip():
        opslog.write("autofix", "skip", "gemini's fix changed nothing", fingerprint=fp)
        sh("git", "checkout", "-f", "main", check=False)
        return None
    ok, tests = run_tests(changed)
    if not ok:
        opslog.write("autofix", "tests", f"AI fix failed tests ({tests}); not pushed", level="warning", fingerprint=fp,
                     details={"files": changed, "title": ans.get("title")})
        sh("git", "checkout", "-f", "main", check=False)
        return None
    title = f"autofix: {ans.get('title') or problem['message'][:60]}"
    body = (f"**Problem** (seen {problem['seen']}× in 7 days, `{problem['source']}`):\n\n```\n{problem['message'][:1500]}\n```\n\n"
            f"**Root cause and fix**\n\n{ans.get('explanation', '')}\n\n**Files:** {', '.join(f'`{c}`' for c in changed)}\n\n"
            f"**Checks:** {tests}\n\n" + (f"Failed run: {problem['run_url']}\n\n" if problem.get("run_url") else "") +
            "Written by Gemini from the ops log; review before merging. Fingerprint: `" + fp + "`")
    if dry_run:
        log.info("dry run: would open PR %s\n%s", title, sh("git", "diff", "--stat").stdout)
        sh("git", "checkout", "-f", "main", check=False)
        return None
    sh("git", "add", *changed)
    sh("git", "-c", "user.name=orbica-autofix", "-c", "user.email=autofix@users.noreply.github.com", "commit", "-m", title, "-m", ans.get("explanation", ""))
    sh("git", "push", "-f", "origin", branch)
    url = sh("gh", "pr", "create", "--base", "main", "--head", branch, "--title", title, "--body", body, "--label", "autofix",
             check=False).stdout.strip()
    if not url.startswith("http"):  # label may not exist yet
        url = sh("gh", "pr", "create", "--base", "main", "--head", branch, "--title", title, "--body", body).stdout.strip()
    sh("git", "checkout", "-f", "main", check=False)

    from src.db.pool import cursor
    from src import notify

    with cursor() as cur:
        cur.execute("UPDATE ops_logs SET fix_pr_url = %s WHERE fingerprint = %s", (url, fp))
    opslog.write("autofix", "pr", f"opened {url}", fingerprint=fp, details={"files": changed})
    notify.emit("autofix.pr", ans.get("title") or "Fix", {"problem": problem["message"][:300], "seen": f"{problem['seen']}× in 7 days",
                "files": changed, "tests": tests, "pr_url": url}, severity="notice", source="Gemini · autofix.yml", key=f"autofix:{fp}")
    return url


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    p = argparse.ArgumentParser(prog="python -m src.ops.autofix")
    p.add_argument("--max", type=int, default=MAX_FIXES)
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args(argv)
    from src.db.pool import cursor
    from src import notify

    with cursor() as cur:
        todo = candidates(cur, a.max)
    log.info("%d problems to try", len(todo))
    for prob in todo:
        try:
            url = fix_one(prob, a.dry_run)
            log.info("%s → %s", prob["fingerprint"], url or "no PR")
        except RuntimeError as exc:  # quota: stop for today
            log.warning("%s; stopping", exc)
            break
        except Exception:  # noqa: BLE001
            log.exception("autofix failed for %s", prob["fingerprint"])
            sh("git", "checkout", "-f", "main", check=False)
    try:
        notify.flush()
    except Exception:  # noqa: BLE001
        log.exception("flush failed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
