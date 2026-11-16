"""Fill in missing rocket photos and agency logos from Wikipedia / Wikimedia
Commons, with provenance.

For each rocket (that has flown) or launching agency without an image:
  1. search English Wikipedia for it,
  2. accept a result only if the article's own short description says it is
     the right kind of thing (a rocket / launch vehicle, or an organisation)
     AND its title contains the entity's name stem, so "Pegasus" never matches
     the mythical horse and "Atlas I" never takes a photo of a different rocket,
  3. take the article's lead image and its Commons author and licence,
  4. record it in entity_images and copy the URL onto the entity.
Entities with no acceptable match keep the site's clean "no photo" fallback.

Run:  python -m src.seed.images [--limit N] [--dry-run]
"""
from __future__ import annotations

import argparse
import logging
import re
import sys
import time
from typing import Any

import httpx

log = logging.getLogger("seed.images")

WIKI = "https://en.wikipedia.org"
COMMONS = "https://commons.wikimedia.org/w/api.php"
HEADERS = {"User-Agent": "OrbicaBot/1.0 (https://orbica.space; image provenance job)"}

ROCKET_DESC = re.compile(r"\b(rockets?|launch (?:vehicle|system)s?|launchers?|boosters?|missiles?)\b", re.I)
AGENCY_DESC = re.compile(r"\b(agency|company|corporation|organi[sz]ation|manufacturer|administration|institute|bureau|enterprise|programme|program|force|ministry|centre|center|startup|business|conglomerate|operator|firm)\b", re.I)


def _stem(name: str) -> str:
    """The distinctive part of a name: its first word ("Zenit 3SL" → "zenit")."""
    w = re.findall(r"[a-z0-9]+", name.lower())
    return w[0] if w else ""


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", s.lower())


def acceptable(entity: str, name: str, title: str, description: str | None) -> tuple[bool, str]:
    """Is this Wikipedia article about this entity? Returns (ok, why)."""
    desc = description or ""
    rx = ROCKET_DESC if entity == "rocket" else AGENCY_DESC
    if not rx.search(desc):
        return False, f"description doesn't describe a {entity}: {desc!r}"
    if entity == "agency":
        # most of the name's distinctive words must be in the title, and the
        # title must not add distinctive words of its own ("Space Services Inc."
        # is not "Made In Space, Inc.")
        stop = {"of", "the", "and", "for", "inc", "ltd", "llc", "co", "corp", "corporation", "company", "space", "agency", "national", "state", "group", "s", "a"}
        mine = {t for t in re.findall(r"[a-z0-9]+", name.lower()) if t not in stop}
        theirs = {t for t in re.findall(r"[a-z0-9]+", title.lower()) if t not in stop}
        if not mine or len(mine & theirs) / len(mine) < 0.8 or theirs - mine - {"program", "programme"} and len(theirs - mine) > 1:
            return False, f"title {title!r} doesn't name {name!r}"
        if theirs - mine:
            return False, f"title {title!r} adds {sorted(theirs - mine)} to {name!r}"
        return True, f"Wikipedia article {title!r}: {desc}"
    stem = _stem(name)
    if len(stem) < 2 or stem not in title.lower():
        return False, f"title {title!r} lacks {stem!r}"
    if entity == "rocket" and re.search(r"\bfamily\b", f"{title} {desc}", re.I):
        return False, f"{title!r} is a family article: its photo may show another variant"
    if entity == "rocket":
        # a variant in our name ("Atlas I", "Titan 34B") must not point at an
        # article about another variant: every distinctive token in the title
        # must appear in our name (family articles like "Delta II" are fine)
        tokens = [t for t in re.findall(r"[a-z0-9]+", title.lower()) if t not in ("rocket", "family", "launch", "vehicle", "the")]
        if not all(t in _norm(name) for t in tokens):
            return False, f"title {title!r} names a different variant than {name!r}"
    return True, f"Wikipedia article {title!r}: {desc}"


def _commons_meta(client: httpx.Client, file_url: str) -> dict[str, Any]:
    from urllib.parse import unquote

    path = file_url.split("?")[0]
    name = unquote(path.split("/")[-2] if "/thumb/" in path else path.split("/")[-1])
    try:
        r = client.get(COMMONS, params={"action": "query", "format": "json", "prop": "imageinfo", "iiprop": "extmetadata|size", "titles": f"File:{name}"})
        page = next(iter(r.json()["query"]["pages"].values()))
        info = (page.get("imageinfo") or [{}])[0]
        md = info.get("extmetadata") or {}
        strip = lambda v: re.sub(r"<[^>]+>", "", v or "").strip()[:160] or None  # noqa: E731
        return {
            "credit": strip((md.get("Artist") or {}).get("value")),
            "license": strip((md.get("LicenseShortName") or {}).get("value")),
            "width": info.get("width"),
            "height": info.get("height"),
        }
    except Exception:  # noqa: BLE001 - metadata is best-effort
        return {}


def find_image(client: httpx.Client, entity: str, name: str) -> dict[str, Any] | None:
    query = f"{name} {'rocket' if entity == 'rocket' else 'space'}"
    r = client.get(f"{WIKI}/w/api.php", params={"action": "query", "list": "search", "srsearch": query, "srlimit": 4, "format": "json"})
    for hit in r.json().get("query", {}).get("search", []):
        title = hit["title"]
        s = client.get(f"{WIKI}/api/rest_v1/page/summary/{title.replace(' ', '_')}").json()
        ok, why = acceptable(entity, name, s.get("title", title), s.get("description"))
        if not ok:
            log.debug("%s: reject %s (%s)", name, title, why)
            continue
        img = ((s.get("originalimage") or {}).get("source") or (s.get("thumbnail") or {}).get("source") or "").split("?")[0]
        if not img or img.lower().endswith((".svg",)) and entity == "rocket":
            continue  # rockets need a photo, not a diagram
        if "/wikipedia/commons/" not in img:
            continue  # hosted on Wikipedia itself = usually a non-free logo we may not reuse
        is_logo_file = img.lower().endswith((".svg", ".png"))
        if entity == "agency" and not is_logo_file:
            continue  # agencies get logos; a photo of a building is not a logo
        meta = _commons_meta(client, img)
        if not meta.get("license"):
            continue  # no licence on record: don't use it
        return {
            "url": img,
            "thumb_url": ((s.get("thumbnail") or {}).get("source") or "").split("?")[0] or None,
            "source": "Wikipedia / Wikimedia Commons",
            "source_url": (s.get("content_urls") or {}).get("desktop", {}).get("page"),
            "kind": "photo" if entity == "rocket" else "logo",
            "match_note": why,
            **meta,
        }
    return None


def run(limit: int = 200, dry_run: bool = False) -> tuple[int, int]:
    from src.db.pool import cursor

    with cursor() as cur:
        cur.execute(
            """SELECT 'rocket' AS t, id, name FROM rocket_vehicles WHERE image_url IS NULL AND coalesce(total_launches, 0) > 0
               UNION ALL
               SELECT 'agency', id, name FROM agencies WHERE logo_url IS NULL AND id IN (SELECT agency_id FROM launch_events)
               LIMIT %s""",
            (limit,),
        )
        todo = cur.fetchall()
    found = 0
    with httpx.Client(headers=HEADERS, timeout=20, follow_redirects=True) as client:
        for row in todo:
            try:
                img = find_image(client, row["t"], row["name"])
            except Exception as e:  # noqa: BLE001 - one bad lookup doesn't stop the run
                log.warning("%s %s: lookup failed (%s)", row["t"], row["name"], type(e).__name__)
                continue
            time.sleep(0.3)  # be gentle with Wikipedia
            if not img:
                log.info("%s %s: no reliable image", row["t"], row["name"])
                continue
            found += 1
            log.info("%s %s ← %s (%s)", row["t"], row["name"], img["source_url"], img.get("license"))
            if dry_run:
                continue
            with cursor() as cur:
                cur.execute(
                    """INSERT INTO entity_images (entity_type, entity_id, kind, url, thumb_url, source, source_url, credit, license, width, height, match_note)
                       VALUES (%(t)s, %(id)s, %(kind)s, %(url)s, %(thumb_url)s, %(source)s, %(source_url)s, %(credit)s, %(license)s, %(width)s, %(height)s, %(match_note)s)
                       ON CONFLICT (entity_type, entity_id) DO UPDATE SET url = EXCLUDED.url, thumb_url = EXCLUDED.thumb_url, source_url = EXCLUDED.source_url,
                         credit = EXCLUDED.credit, license = EXCLUDED.license, match_note = EXCLUDED.match_note, verified_at = now()""",
                    {"t": row["t"], "id": row["id"], "credit": None, "license": None, "width": None, "height": None, **img},
                )
                if row["t"] == "rocket":
                    cur.execute("UPDATE rocket_vehicles SET image_url = %s WHERE id = %s AND image_url IS NULL", (img["url"], row["id"]))
                else:
                    cur.execute("UPDATE agencies SET logo_url = %s WHERE id = %s AND logo_url IS NULL", (img["url"], row["id"]))
    log.info("images: %d of %d filled", found, len(todo))
    return found, len(todo)


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    p = argparse.ArgumentParser(prog="python -m src.seed.images")
    p.add_argument("--limit", type=int, default=200)
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args(argv)
    run(a.limit, a.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main())
