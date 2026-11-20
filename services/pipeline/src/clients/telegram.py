"""Send operator alerts to Telegram (the @orbica_alerts_bot chat).

Configured by two environment variables, set as GitHub Actions secrets:
  TELEGRAM_BOT_TOKEN  from @BotFather
  TELEGRAM_CHAT_ID    the chat the bot reports to

Without them every call is a logged no-op, so local runs and forks never fail
for lack of a bot. Sending is best-effort: an alert that can't be delivered is
logged, never raised, so alerting can't break the job it reports on.
"""
from __future__ import annotations

import html
import logging
import os
import re

import httpx

log = logging.getLogger("telegram")

API = "https://api.telegram.org"
MAX_MESSAGE_CHARS = 4096  # Telegram's limit for one message

# The bot token is part of every request URL, and httpx logs each request URL
# at INFO ("HTTP Request: POST https://api.telegram.org/bot<token>/..."). This
# filter blanks the token in those lines for every logger that passes through
# the "httpx" logger.
_TOKEN_IN_URL = re.compile(r"/bot\d+:[A-Za-z0-9_-]+")


class _RedactBotToken(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        msg = record.getMessage()
        if "/bot" in msg:
            record.msg = _TOKEN_IN_URL.sub("/bot<redacted>", msg)
            record.args = None
        return True


logging.getLogger("httpx").addFilter(_RedactBotToken())


def configured() -> bool:
    return bool(os.environ.get("TELEGRAM_BOT_TOKEN") and os.environ.get("TELEGRAM_CHAT_ID"))


def esc(text: object) -> str:
    """Escape a value for Telegram HTML (parse_mode=HTML)."""
    return html.escape(str(text), quote=False)


def _strip_tags(text: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", text))


def send(text: str, *, parse_html: bool = False, buttons: list[tuple[str, str]] | None = None) -> bool:
    """Send a message. Returns True if Telegram accepted it.

    parse_html: text is Telegram HTML (<b>, <i>, <code>, <a href>); values
    must go through esc(). If Telegram rejects the markup, the message is
    re-sent as plain text, so a formatting slip never loses an alert.
    buttons: (label, url) pairs shown as link buttons under the message.
    """
    token = os.environ.get("TELEGRAM_BOT_TOKEN")
    chat_id = os.environ.get("TELEGRAM_CHAT_ID")
    if not (token and chat_id):
        log.info("Telegram not configured; alert not sent:\n%s", text)
        return False
    if len(text) > MAX_MESSAGE_CHARS:
        text = text[: MAX_MESSAGE_CHARS - 2] + " …"
        if parse_html:  # a cut can split a tag; plain text is safe
            text, parse_html = _strip_tags(text)[: MAX_MESSAGE_CHARS - 2] + " …", False
    body: dict = {"chat_id": chat_id, "text": text, "disable_web_page_preview": True}
    if parse_html:
        body["parse_mode"] = "HTML"
    urls = [(label, url) for label, url in (buttons or []) if url and url.startswith("http")]
    if urls:  # two buttons per row
        body["reply_markup"] = {"inline_keyboard": [
            [{"text": label, "url": url} for label, url in urls[i:i + 2]] for i in range(0, len(urls), 2)]}
    try:
        r = httpx.post(f"{API}/bot{token}/sendMessage", json=body, timeout=20)
        if r.status_code == 400 and parse_html:
            log.warning("Telegram rejected the HTML (%s); re-sending as plain text", r.text[:200])
            body.pop("parse_mode")
            body["text"] = _strip_tags(text)
            r = httpx.post(f"{API}/bot{token}/sendMessage", json=body, timeout=20)
        if r.status_code != 200:
            # Telegram's error body never contains the token; the URL does, so
            # log the description only.
            log.error("Telegram rejected the alert: %s %s", r.status_code, r.text[:200])
            return False
        return True
    except httpx.HTTPError as exc:
        log.error("Telegram unreachable: %s", type(exc).__name__)
        return False
