"""What the post-sync Telegram alert says, and when it stays quiet."""
from __future__ import annotations

from src.clients import telegram
from src.sync.alert import RunReport, build_message

URL = "https://github.com/viny4/orbica/actions/runs/1"


def test_clean_run_sends_nothing():
    assert build_message(RunReport(jobs_logged=30)) is None


def test_failed_jobs_are_listed_with_reasons():
    msg = build_message(RunReport(failed_jobs={"tle-active": "403 Forbidden", "news": ""}, jobs_logged=30), URL)
    assert msg.startswith("🔴")
    assert "• tle-active: 403 Forbidden" in msg
    assert "• news" in msg
    assert msg.endswith(URL)


def test_data_health_problems_are_listed_once_each():
    report = RunReport(
        failed_jobs={"data-health": ""},
        health_problems=["satellites dropped from 28,149 to 3,000", "no news articles published in the last 3 days"],
        jobs_logged=30,
    )
    msg = build_message(report)
    assert "Data health:" in msg
    assert "• satellites dropped from 28,149 to 3,000" in msg
    assert "• data-health" not in msg  # summarised by its problems, not as a bare job name


def test_workflow_crash_without_logs_is_reported():
    msg = build_message(RunReport(workflow_failed=True, jobs_logged=0))
    assert "before writing any logs" in msg


def test_recovery_note_after_a_failed_run():
    msg = build_message(RunReport(jobs_logged=30, previous_run_failed=True))
    assert msg.startswith("✅")


def test_failures_win_over_recovery_note():
    msg = build_message(RunReport(failed_jobs={"news": "timeout"}, previous_run_failed=True))
    assert msg.startswith("🔴")


def test_send_is_a_no_op_without_credentials(monkeypatch):
    monkeypatch.delenv("TELEGRAM_BOT_TOKEN", raising=False)
    monkeypatch.delenv("TELEGRAM_CHAT_ID", raising=False)
    assert telegram.configured() is False
    assert telegram.send("hello") is False


def test_bot_token_is_redacted_from_httpx_request_logs(caplog):
    import logging

    caplog.set_level(logging.INFO, logger="httpx")
    logging.getLogger("httpx").info(
        'HTTP Request: %s %s "%s"', "POST",
        "https://api.telegram.org/bot123456:AAEsecret-token_x/sendMessage", "HTTP/1.1 200 OK",
    )
    assert "AAEsecret" not in caplog.text
    assert "/bot<redacted>/sendMessage" in caplog.text
