"""Find empty fields and fill them, only from sources we can prove.

  report   counts empty fields per table/field, stores a snapshot, and sends the
           numbers with the change since last week to Telegram.
  fill     fills empty fields, never overwriting anything:
             1. Wikidata: the entity is found through its Wikipedia article
                (the same strict matching as the image job), then its
                machine-readable claims (height, mass, inception…) are read.
             2. Gemini (optional, GEMINI_API_KEY): a role prompt asks it to find
                the value with Google Search and return the source URL and the
                exact sentence stating it. Our code then opens that page itself
                and keeps the value only if the sentence is really there, the
                value is in it, and the value is plausible. Otherwise it's dropped.
           Every value is recorded in field_provenance with its source.
  drafts   for empty descriptions: Gemini rewrites the entity's Wikipedia
           summary (and nothing else) into 2–3 sentences, saved as a pending
           draft; nothing is shown on the site until approved.
  approve / reject --ids 1,2   publish or discard drafts.

Run:  python -m src.seed.gaps {report|fill|drafts|approve|reject} [--limit N] [--ids ...] [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import time
from datetime import datetime, timezone
from typing import Any

import httpx

from src.seed.images import HEADERS, WIKI, acceptable

log = logging.getLogger("seed.gaps")

# table → (entity type, filter for rows that matter, {field: (wikidata property, unit kind, plausible range)})
FIELDS: dict[str, tuple[str, str, dict[str, tuple[str | None, str, tuple[float, float]]]]] = {
    "rocket_vehicles": ("rocket", "coalesce(total_launches, 0) > 0", {
        "height_m": ("P2048", "length", (3, 150)),
        "diameter_m": ("P2386", "length", (0.3, 15)),
        "mass_kg": ("P2067", "mass", (2_000, 6_000_000)),
        "payload_leo_kg": (None, "mass", (1, 200_000)),
    }),
    "agencies": ("agency", "id IN (SELECT agency_id FROM launch_events)", {
        "founding_year": ("P571", "year", (1900, datetime.now(timezone.utc).year)),
        "website": ("P856", "url", (0, 0)),
    }),
    "satellites": ("satellite", "reentry_date IS NULL", {
        "mass_kg": ("P2067", "mass", (0.1, 500_000)),
    }),
}
LENGTH_UNITS = {"Q11573": 1.0, "Q174728": 0.01, "Q3710": 0.3048, "Q174789": 0.001}  # m, cm, ft, mm
MASS_UNITS = {"Q11570": 1.0, "Q191118": 1000.0, "Q100995": 0.45359237, "Q41803": 0.001}  # kg, t, lb, g
LABEL = {"height_m": "height (metres)", "diameter_m": "diameter (metres)", "mass_kg": "launch mass (kg)", "payload_leo_kg": "payload to low Earth orbit (kg)",
         "founding_year": "founding year", "website": "official website"}
TRUSTED = re.compile(r"(nasa\.gov|esa\.int|isro\.gov\.in|jaxa\.jp|cnsa\.gov\.cn|roscosmos\.ru|spacex\.com|blueorigin\.com|rocketlabusa\.com|arianespace\.com|ulalaunch\.com|northropgrumman\.com|wikipedia\.org|space\.skyrocket\.de|nssdc\.gsfc\.nasa\.gov)", re.I)

GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-flash-latest")
ROLE = (
    "You are a careful space-industry data researcher for Orbica, a public reference site. "
    "You look up one fact at a time using Google Search and report it only if a reliable page states it explicitly. "
    "Prefer official sources (space agencies, the manufacturer or operator), then Wikipedia, then Gunter's Space Page. "
    "Never estimate, convert from memory or guess. If no page states the value plainly, answer with value null. "
    "Reply with only a JSON object: {\"value\": number|string|null, \"unit\": string, \"source_url\": string, \"quote\": string} "
    "where quote is the exact sentence or table row copied from source_url that contains the value."
)


# ── report ──────────────────────────────────────────────────────────────────

def counts() -> list[dict[str, Any]]:
    from src.db.pool import cursor

    out = []
    with cursor() as cur:
        for table, (_t, where, fields) in FIELDS.items():
            cols = ", ".join(f"count(*) FILTER (WHERE {f} IS NULL) AS {f}" for f in fields)
            cur.execute(f"SELECT count(*) AS total, {cols} FROM {table} WHERE {where}")
            r = cur.fetchone()
            out += [{"table": table, "field": f, "missing": r[f], "total": r["total"]} for f in fields]
    return out


def report(dry_run: bool = False) -> str:
    from src.db.pool import cursor
    from src import notify

    now = counts()
    with cursor() as cur:
        cur.execute("SELECT table_name, field, missing FROM gap_snapshots WHERE taken_at = (SELECT max(taken_at) FROM gap_snapshots)")
        prev = {(r["table_name"], r["field"]): r["missing"] for r in cur.fetchall()}
        if not dry_run:
            for c in now:
                cur.execute("INSERT INTO gap_snapshots (table_name, field, missing, total) VALUES (%s, %s, %s, %s)", (c["table"], c["field"], c["missing"], c["total"]))
    lines = []
    for c in now:
        p = prev.get((c["table"], c["field"]))
        trend = "" if p is None else (" (no change)" if p == c["missing"] else f" ({c['missing'] - p:+d} since last report)")
        lines.append(f"{c['table']}.{c['field']}: {c['missing']:,} of {c['total']:,} empty{trend}")
    text = "\n" + "\n".join(lines)
    if not dry_run:
        notify.emit("gaps.weekly", "📋 Weekly data gaps", {"empty_fields": text, "note": "the daily filler works these down from Wikidata and verified sources"},
                    source="gap report", key=f"gaps.weekly:{datetime.now(timezone.utc):%Y-%W}")
        notify.flush()
    log.info("%s", text)
    return text


# ── resolve an entity to its Wikipedia article / Wikidata item ──────────────

def _sat_ok(name: str, title: str, desc: str | None) -> bool:
    n = re.sub(r"[^a-z0-9]", "", name.lower())
    t = re.sub(r"[^a-z0-9]", "", title.lower())
    return bool(re.search(r"satellite|spacecraft|space probe|observatory|space telescope", desc or "", re.I)) and len(n) >= 3 and (n in t or t in n)


def resolve(client: httpx.Client, entity: str, name: str) -> dict[str, Any] | None:
    """The Wikipedia summary of the article about this entity, or None."""
    q = f"{name} {'rocket' if entity == 'rocket' else 'satellite' if entity == 'satellite' else 'space'}"
    hits = client.get(f"{WIKI}/w/api.php", params={"action": "query", "list": "search", "srsearch": q, "srlimit": 4, "format": "json"}).json()
    for h in hits.get("query", {}).get("search", []):
        s = client.get(f"{WIKI}/api/rest_v1/page/summary/{h['title'].replace(' ', '_')}").json()
        title, desc = s.get("title", h["title"]), s.get("description")
        ok = _sat_ok(name, title, desc) if entity == "satellite" else acceptable(entity, name, title, desc)[0]
        if ok:
            return s
    return None


# ── Wikidata ────────────────────────────────────────────────────────────────

def _claim(entity: dict[str, Any], prop: str) -> dict[str, Any] | None:
    claims = [c for c in entity.get("claims", {}).get(prop, []) if c.get("rank") != "deprecated"]
    claims.sort(key=lambda c: c.get("rank") != "preferred")
    return (claims[0].get("mainsnak", {}).get("datavalue") or {}) if claims else None


def wikidata_value(entity: dict[str, Any], prop: str, kind: str) -> float | int | str | None:
    dv = _claim(entity, prop)
    if not dv:
        return None
    v = dv.get("value")
    if kind in ("length", "mass") and isinstance(v, dict):
        unit = str(v.get("unit", "")).rsplit("/", 1)[-1]
        factor = (LENGTH_UNITS if kind == "length" else MASS_UNITS).get(unit)
        return round(float(v["amount"]) * factor, 3) if factor else None
    if kind == "year" and isinstance(v, dict) and v.get("time"):
        m = re.match(r"[+-](\d{4})", v["time"])
        return int(m.group(1)) if m else None
    if kind == "url" and isinstance(v, str) and v.startswith("http"):
        return v
    return None


def rocket_density_ok(mass_kg: Any, height_m: Any, diameter_m: Any) -> bool:
    """A fuelled rocket's mass over its bounding cylinder is roughly 100–1,500
    kg/m³; values far outside mean a wrong unit or a wrong entry (Wikidata once
    gave Proton-M as 712.8 "kg")."""
    try:
        m, h, d = float(mass_kg), float(height_m), float(diameter_m)
    except (TypeError, ValueError):
        return True  # can't check without all three
    vol = 3.14159 * (d / 2) ** 2 * h
    return vol <= 0 or 30 <= m / vol <= 2_000


def plausible(field: str, value: Any, rng: tuple[float, float], kind: str) -> bool:
    if kind == "url":
        return isinstance(value, str) and value.startswith("http")
    try:
        x = float(value)
    except (TypeError, ValueError):
        return False
    return rng[0] <= x <= rng[1]


# ── Gemini, verified ────────────────────────────────────────────────────────

def _page_text(client: httpx.Client, url: str) -> str:
    r = client.get(url, timeout=25)
    r.raise_for_status()
    t = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", r.text)
    t = re.sub(r"<[^>]+>", " ", t)
    return re.sub(r"\s+", " ", re.sub(r"&nbsp;|&#160;", " ", t)).lower()


def _num_variants(value: Any) -> list[str]:
    try:
        x = float(value)
    except (TypeError, ValueError):
        return [str(value).lower()]
    whole = int(round(x))
    out = {f"{x:g}", f"{whole}", f"{whole:,}", f"{x:,.1f}".rstrip("0").rstrip("."), f"{whole:,}".replace(",", " ")}
    if x >= 1000:
        out |= {f"{x / 1000:g}", f"{x / 1000:.1f}".rstrip("0").rstrip(".")}  # "22.8 t" for 22,800 kg
    return [v for v in out if v]


def verify(client: httpx.Client, answer: dict[str, Any]) -> tuple[bool, str]:
    """Our check of an AI answer: the quote is on the page and states the value."""
    url, quote, value = answer.get("source_url") or "", (answer.get("quote") or "").strip(), answer.get("value")
    if value in (None, "") or not url.startswith("http") or len(quote) < 12:
        return False, "no value, source or quote"
    if "vertexaisearch.cloud.google.com" in url:
        # Google's grounding redirect: follow it to the real page first
        try:
            r = client.get(url, timeout=20)
            url = str(r.url)
            if "vertexaisearch.cloud.google.com" in url:  # a page that redirects by meta tag / script
                m = re.search(r'(?:http-equiv="refresh"[^>]*url=|location(?:\.href)?\s*=\s*["\'])(https?://[^"\'>\s]+)', r.text, re.I)
                if m:
                    url = m.group(1)
            answer["source_url"] = url
        except Exception as e:  # noqa: BLE001
            return False, f"source redirect didn't open ({type(e).__name__})"
    if not TRUSTED.search(url):
        return False, f"source not on the trusted list: {url}"
    try:
        page = _page_text(client, url)
    except Exception as e:  # noqa: BLE001
        return False, f"source didn't open ({type(e).__name__})"
    q = re.sub(r"\s+", " ", quote).lower()
    # tolerate small citation marks: require a long run of the quote on the page
    core = re.sub(r"\[\d+\]", "", q)[:160]
    if core not in page and core[: max(40, len(core) // 2)] not in page:
        return False, "quoted sentence not found on the page"
    if not any(v.lower() in q for v in _num_variants(value)):
        return False, "value not in the quoted sentence"
    return True, "quote found on page"


def gemini(client: httpx.Client, prompt: str, search: bool = True, role: str = "") -> str | None:
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        return None
    body: dict[str, Any] = {
        "systemInstruction": {"parts": [{"text": role or ROLE}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0},
    }
    if search:
        body["tools"] = [{"google_search": {}}]
    r = client.post(f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent",
                    headers={"x-goog-api-key": key, "Content-Type": "application/json"}, json=body, timeout=60)
    if r.status_code >= 400:
        try:  # Google's own reason (quota, model name…); never includes the key
            msg = r.json().get("error", {}).get("message", "")[:300]
        except ValueError:
            msg = r.text[:300]
        log.warning("gemini %s (%s): %s", r.status_code, GEMINI_MODEL, msg)
        if r.status_code == 429:
            raise RuntimeError("gemini rate limit")
    r.raise_for_status()
    parts = (r.json().get("candidates") or [{}])[0].get("content", {}).get("parts", [])
    return "".join(p.get("text", "") for p in parts) or None


def _json(text: str | None) -> dict[str, Any] | None:
    if not text:
        return None
    m = re.search(r"\{.*\}", text, re.S)
    try:
        return json.loads(m.group(0)) if m else None
    except json.JSONDecodeError:
        return None


def _to_unit(field: str, value: Any, unit: str | None) -> Any:
    """Normalise Gemini's unit to the column's (metres / kg)."""
    try:
        x = float(str(value).replace(",", ""))
    except (TypeError, ValueError):
        return value
    u = (unit or "").lower().strip()
    if field.endswith("_kg"):
        return x * 1000 if u in ("t", "tonne", "tonnes", "metric ton", "metric tons") else x * 0.45359237 if u in ("lb", "lbs", "pounds") else x
    if field.endswith("_m"):
        return x * 0.3048 if u in ("ft", "feet") else x
    return int(x) if field == "founding_year" else x


# ── fill ────────────────────────────────────────────────────────────────────

def fill(limit: int = 40, dry_run: bool = False) -> dict[str, int]:
    from src.db.pool import cursor
    from src import notify

    stats = {"wikidata": 0, "gemini": 0, "rejected": 0, "checked": 0}
    filled_lines: list[str] = []
    rejected_lines: list[str] = []
    use_ai = bool(os.environ.get("GEMINI_API_KEY"))
    ai_budget = limit
    with httpx.Client(headers=HEADERS, timeout=25, follow_redirects=True) as client:
        for table, (etype, where, fields) in FIELDS.items():
            cond = " OR ".join(f"{f} IS NULL" for f in fields)
            with cursor() as cur:
                cur.execute(
                    f"""SELECT id, name, {', '.join(fields)} FROM {table} t WHERE {where} AND ({cond})
                        AND NOT EXISTS (SELECT 1 FROM field_provenance p WHERE p.entity_id = t.id
                                        AND p.method = ANY(%s) AND p.filled_at > now() - interval '30 days')
                        ORDER BY random() LIMIT %s""",
                    # a Wikidata-only miss mustn't stop the AI from trying later
                    (["checked-none"] if use_ai else ["checked-none", "checked-none-wikidata"], limit),
                )
                rows = cur.fetchall()
            for row in rows:
                stats["checked"] += 1
                empty = [f for f in fields if row[f] is None]
                found: dict[str, tuple[Any, str, str | None, str | None, str]] = {}
                try:
                    summary = resolve(client, etype, row["name"])
                    qid = (summary or {}).get("wikibase_item")
                    if qid:
                        ent = client.get(f"https://www.wikidata.org/wiki/Special:EntityData/{qid}.json").json()["entities"][qid]
                        for f in empty:
                            prop, kind, rng = fields[f]
                            if not prop:
                                continue
                            v = wikidata_value(ent, prop, kind)
                            if v is not None and plausible(f, v, rng, kind):
                                found[f] = (v, "wikidata", f"https://www.wikidata.org/wiki/{qid}#{prop}", None, f"Wikidata {qid} · {prop}")
                    for f in [f for f in empty if f not in found]:
                        if not use_ai or ai_budget <= 0:
                            break
                        ai_budget -= 1
                        prop, kind, rng = fields[f]
                        try:
                            ans = _json(gemini(client, f"Find the {LABEL.get(f, f)} of the {etype} \"{row['name']}\"."))
                        except RuntimeError:  # per-minute limit: wait it out once, then give up for today
                            time.sleep(65)
                            ans = _json(gemini(client, f"Find the {LABEL.get(f, f)} of the {etype} \"{row['name']}\"."))
                        time.sleep(8)  # ~7 calls a minute: inside the free tier's limit
                        if not ans or ans.get("value") in (None, ""):
                            continue
                        ans["value"] = _to_unit(f, ans.get("value"), ans.get("unit"))
                        ok, why = verify(client, ans)
                        if ok and plausible(f, ans["value"], rng, kind):
                            host = re.sub(r"^https?://(www\.)?", "", ans["source_url"]).split("/")[0]
                            found[f] = (ans["value"], "gemini-verified", ans["source_url"], ans.get("quote"), host)
                        else:
                            stats["rejected"] += 1
                            rejected_lines.append(f"{row['name']} {f}: {why if not ok else 'implausible value'}")
                except Exception as e:  # noqa: BLE001 - one entity's failure doesn't stop the run
                    log.warning("%s %s: %s", etype, row["name"], type(e).__name__)
                    if "rate limit" not in str(e):
                        continue
                    # AI quota gone for today: still store what Wikidata already found
                    use_ai = False
                    if not found:
                        continue
                if etype == "rocket" and "mass_kg" in found:
                    h = found.get("height_m", (row["height_m"],))[0]
                    d = found.get("diameter_m", (row["diameter_m"],))[0]
                    if not rocket_density_ok(found["mass_kg"][0], h, d):
                        rejected_lines.append(f"{row['name']} mass_kg {found['mass_kg'][0]}: inconsistent with its size")
                        stats["rejected"] += 1
                        del found["mass_kg"]
                if not found:
                    if not dry_run:
                        with cursor() as cur:  # don't re-ask about this one for 30 days
                            cur.execute("""INSERT INTO field_provenance (entity_type, entity_id, field, value, method, source)
                                           VALUES (%s, %s, '*', '', %s, 'no source') ON CONFLICT (entity_type, entity_id, field)
                                           DO UPDATE SET method = EXCLUDED.method, filled_at = now()""",
                                        (etype, row["id"], "checked-none" if use_ai else "checked-none-wikidata"))
                    continue
                for f, (v, method, url, quote, source) in found.items():
                    stats["wikidata" if method == "wikidata" else "gemini"] += 1
                    filled_lines.append(f"{row['name']} {f} = {v} ({source})")
                    if dry_run:
                        continue
                    with cursor() as cur:
                        cur.execute(f"UPDATE {table} SET {f} = %s WHERE id = %s AND {f} IS NULL", (v, row["id"]))
                        cur.execute("""INSERT INTO field_provenance (entity_type, entity_id, field, value, method, source, source_url, quote)
                                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT (entity_type, entity_id, field) DO NOTHING""",
                                    (etype, row["id"], f, str(v), method, source, url, quote))
    log.info("fill: %s", stats)
    for line in filled_lines:
        log.info("filled %s", line)
    for line in rejected_lines:
        log.info("rejected %s", line)
    if not dry_run and (filled_lines or rejected_lines):
        notify.emit("gaps.filled", f"🧩 Data gaps filled: {len(filled_lines)}", {
            "from_wikidata": stats["wikidata"], "from_verified_sources": stats["gemini"], "rejected_ai_answers": stats["rejected"],
            "filled": "\n" + "\n".join(filled_lines[:25]) + (f"\n… and {len(filled_lines) - 25} more" if len(filled_lines) > 25 else ""),
            "rejected": ("\n" + "\n".join(rejected_lines[:10])) if rejected_lines else "none",
        }, source="gap filler")
        notify.flush()
    return stats


# ── drafts (AI text, approval required) ─────────────────────────────────────

def drafts(limit: int = 10, dry_run: bool = False) -> int:
    from src.db.pool import cursor
    from src import notify

    if not os.environ.get("GEMINI_API_KEY"):
        log.info("drafts: no GEMINI_API_KEY")
        return 0
    made = []
    with httpx.Client(headers=HEADERS, timeout=25, follow_redirects=True) as client:
        for table, (etype, where, _f) in FIELDS.items():
            with cursor() as cur:
                cur.execute(f"""SELECT id, name FROM {table} t WHERE {where} AND (description IS NULL OR description = '')
                                AND NOT EXISTS (SELECT 1 FROM content_drafts d WHERE d.entity_id = t.id AND d.field = 'description')
                                LIMIT %s""", (limit,))
                rows = cur.fetchall()
            for row in rows:
                s = resolve(client, etype, row["name"])
                if not s or len(s.get("extract") or "") < 80:
                    continue
                text = gemini(client, "Rewrite this Wikipedia summary as 2–3 plain sentences for a general reader. Use only facts in the text; add nothing.\n\n"
                              f"Subject: {row['name']}\nText: {s['extract']}\n\nReply with only the sentences.", search=False)
                time.sleep(4)
                if not text:
                    continue
                url = (s.get("content_urls") or {}).get("desktop", {}).get("page")
                if dry_run:
                    made.append((0, row["name"], text.strip()))
                    continue
                with cursor() as cur:
                    cur.execute("""INSERT INTO content_drafts (entity_type, entity_id, field, draft, based_on, model)
                                   VALUES (%s, %s, 'description', %s, %s, %s) ON CONFLICT DO NOTHING RETURNING id""",
                                (etype, row["id"], text.strip(), url, GEMINI_MODEL))
                    r = cur.fetchone()
                    if r:
                        made.append((r["id"], row["name"], text.strip()))
    if made and not dry_run:
        notify.emit("drafts.pending", f"✍️ {len(made)} description drafts need your review", {
            "drafts": "\n" + "\n\n".join(f"#{i} {n}:\n{t[:400]}" for i, n, t in made),
            "approve": "GitHub → Actions → Data Gaps → Run workflow → action approve, ids e.g. 12,13 (or reject)",
        }, severity="notice", source="gap filler")
        notify.flush()
    return len(made)


def review(ids: list[int], approve: bool) -> int:
    from src.db.pool import cursor

    done = 0
    with cursor() as cur:
        cur.execute("SELECT id, entity_type, entity_id, field, draft FROM content_drafts WHERE id = ANY(%s) AND status = 'pending'", (ids,))
        for d in cur.fetchall():
            if approve:
                table = {"rocket": "rocket_vehicles", "agency": "agencies", "satellite": "satellites"}[d["entity_type"]]
                cur.execute(f"UPDATE {table} SET description = %s WHERE id = %s AND (description IS NULL OR description = '')", (d["draft"], d["entity_id"]))
            cur.execute("UPDATE content_drafts SET status = %s, reviewed_at = now() WHERE id = %s", ("approved" if approve else "rejected", d["id"]))
            done += 1
    log.info("%s %d drafts", "approved" if approve else "rejected", done)
    return done


def probe() -> None:
    """Which Gemini models this key can use, with and without Google Search."""
    global GEMINI_MODEL
    models = list(dict.fromkeys([GEMINI_MODEL, "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-flash-lite-latest"]))
    with httpx.Client(headers=HEADERS, timeout=60) as client:
        for m in models:
            for search in (False, True):
                GEMINI_MODEL = m
                try:
                    out = gemini(client, "Reply with the JSON {\"value\": 1}.", search=search)
                    log.info("probe %s search=%s: OK %s", m, search, (out or "")[:40].replace("\n", " "))
                except Exception as e:  # noqa: BLE001
                    log.info("probe %s search=%s: FAIL %s", m, search, str(e)[:80])
                time.sleep(3)


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    p = argparse.ArgumentParser(prog="python -m src.seed.gaps")
    p.add_argument("action", choices=["report", "fill", "drafts", "approve", "reject", "probe"])
    p.add_argument("--limit", type=int, default=40)
    p.add_argument("--ids", default="")
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args(argv)
    if a.action == "probe":
        probe()
    elif a.action == "report":
        report(a.dry_run)
    elif a.action == "fill":
        fill(a.limit, a.dry_run)
    elif a.action == "drafts":
        drafts(a.limit, a.dry_run)
    else:
        ids = [int(x) for x in re.findall(r"\d+", a.ids)]
        review(ids, a.action == "approve")
    return 0


if __name__ == "__main__":
    sys.exit(main())
