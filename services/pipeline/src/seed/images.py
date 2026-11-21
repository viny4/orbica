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


# ── Gemini fallback (rockets) ────────────────────────────────────────────────
# When Wikipedia has no usable lead photo, Gemini searches the web for a
# freely licensed photo of the exact rocket on Wikimedia Commons. Its answer
# is only a lead: our code re-checks the file on Commons itself (exists, is a
# photo, has a licence, and its title/description/categories name this exact
# rocket) before anything is saved.
GEMINI_ROLE = (
    "You are a careful image researcher for Orbica, a public space reference site. "
    "Use Google Search to find a real PHOTOGRAPH of one specific rocket (on the pad, launching, or on display) "
    "that is hosted on Wikimedia Commons, so it is freely licensed. Not a diagram, logo, render, model or a "
    "different variant of the rocket family. If you cannot find one for this exact rocket, answer with file null. "
    'Reply with only a JSON object: {"file": "File:<exact Commons file name>"|null, "why": string}.'
)


def _commons_file(client: httpx.Client, title: str) -> dict[str, Any] | None:
    r = client.get(COMMONS, params={"action": "query", "format": "json", "prop": "imageinfo|categories",
                                    "iiprop": "url|mime|size|extmetadata", "iiurlwidth": 640, "cllimit": 50, "titles": title})
    page = next(iter(r.json().get("query", {}).get("pages", {}).values()), {})
    info = (page.get("imageinfo") or [None])[0]
    if not info:
        return None
    md = info.get("extmetadata") or {}
    strip = lambda v: re.sub(r"<[^>]+>", " ", v or "").strip()  # noqa: E731
    return {
        "title": page.get("title", title),
        "url": info.get("url"),
        "thumb_url": info.get("thumburl"),
        "page_url": info.get("descriptionurl"),
        "mime": info.get("mime", ""),
        "width": info.get("width"),
        "height": info.get("height"),
        "credit": strip((md.get("Artist") or {}).get("value"))[:160] or None,
        "license": strip((md.get("LicenseShortName") or {}).get("value"))[:160] or None,
        "text": " ".join([page.get("title", ""), strip((md.get("ImageDescription") or {}).get("value")),
                          strip((md.get("ObjectName") or {}).get("value")),
                          " ".join(c["title"] for c in page.get("categories", []))]),
    }


def commons_ok(name: str, f: dict[str, Any]) -> tuple[bool, str]:
    """Is this Commons file a licensed photo of exactly this rocket?"""
    if f["mime"] not in ("image/jpeg", "image/png", "image/webp"):
        return False, f"not a photo ({f['mime']})"
    if not f["license"]:
        return False, "no licence on Commons"
    if (f["width"] or 0) < 400:
        return False, "too small"
    if re.search(r"\b(diagram|logo|render(ing)?|drawing|scheme|schematic|model|patch|emblem|insignia)\b", f["title"], re.I):
        return False, f"{f['title']!r} looks like a drawing, logo or model"
    # the full name, punctuation-insensitive ("Long March 2C" → "longmarch2c"),
    # must appear in the file's own title, description or categories
    if _norm(name) not in _norm(f["text"]):
        return False, f"{f['title']!r} doesn't name {name!r}"
    return True, f"Commons {f['title']!r} names {name!r}"


def find_image_gemini(client: httpx.Client, name: str, family: str | None) -> dict[str, Any] | None:
    from src.seed.gaps import _json, gemini

    what = f'the rocket "{name}"' + (f' (rocket family: {family})' if family else "")
    ans = _json(gemini(client, f"Find a Wikimedia Commons photograph of {what}.", role=GEMINI_ROLE))
    file = (ans or {}).get("file")
    if not file:
        return None
    file = "File:" + re.sub(r"^(File|Image):", "", str(file).split("/wiki/")[-1]).replace("_", " ").strip()
    f = _commons_file(client, file)
    if not f:
        log.info("rocket %s: Gemini's %s isn't on Commons", name, file)
        return None
    ok, why = commons_ok(name, f)
    if not ok:
        log.info("rocket %s: reject Gemini's %s (%s)", name, file, why)
        return None
    return {
        "url": f["url"], "thumb_url": f["thumb_url"], "source": "Wikimedia Commons (found by Gemini search)",
        "source_url": f["page_url"], "kind": "photo", "match_note": why,
        "credit": f["credit"], "license": f["license"], "width": f["width"], "height": f["height"],
    }


def _mark_searched(rocket_id: Any) -> None:
    from src.db.pool import cursor

    with cursor() as cur:
        cur.execute(
            """INSERT INTO field_provenance (entity_type, entity_id, field, value, method, source)
               VALUES ('rocket', %s, 'image_url', '', 'checked-none-gemini', 'no source')
               ON CONFLICT (entity_type, entity_id, field) DO UPDATE SET method = EXCLUDED.method, filled_at = now()
               WHERE field_provenance.method LIKE 'checked-none%%'""",
            (rocket_id,),
        )


def run(limit: int = 200, dry_run: bool = False, ai: bool = False) -> tuple[int, int]:
    """ai=True (manual runs, needs GEMINI_API_KEY): rockets Wikipedia can't
    illustrate get a Gemini web search, and unflown rockets are included too."""
    import os

    from src.db.pool import cursor

    ai = ai and bool(os.environ.get("GEMINI_API_KEY"))
    with cursor() as cur:
        cur.execute(
            """SELECT 'rocket' AS t, r.id, r.name, f.name AS family
                 FROM rocket_vehicles r LEFT JOIN rocket_families f ON f.id = r.family_id
                -- no photo yet, or only a stand-in (launch/family photo) we'd like to upgrade
                WHERE (r.image_url IS NULL OR EXISTS (SELECT 1 FROM entity_images e WHERE e.entity_type = 'rocket'
                       AND e.entity_id = r.id AND e.kind = 'fallback'))
                  AND (coalesce(r.total_launches, 0) > 0 OR %(ai)s)
                  -- AI runs skip rockets Gemini already searched in the last 30 days
                  AND NOT (%(ai)s AND EXISTS (SELECT 1 FROM field_provenance p WHERE p.entity_type = 'rocket'
                       AND p.entity_id = r.id AND p.field = 'image_url' AND p.method = 'checked-none-gemini'
                       AND p.filled_at > now() - interval '30 days'))
               UNION ALL
               SELECT 'agency', id, name, NULL FROM agencies WHERE logo_url IS NULL AND id IN (SELECT agency_id FROM launch_events)
               LIMIT %(limit)s""",
            {"ai": ai, "limit": limit},
        )
        todo = cur.fetchall()
    found = 0
    with httpx.Client(headers=HEADERS, timeout=20, follow_redirects=True) as client:
        for row in todo:
            try:
                img = find_image(client, row["t"], row["name"])
                if not img and ai and row["t"] == "rocket":
                    time.sleep(7)  # free tier: ~10 requests a minute
                    img = find_image_gemini(client, row["name"], row["family"])
                    if not img and not dry_run:
                        _mark_searched(row["id"])
            except RuntimeError as e:  # Gemini quota used up: finish without it
                log.warning("%s: Gemini stopped (%s); continuing with Wikipedia only", row["name"], e)
                ai = False
                continue
            except Exception as e:  # noqa: BLE001 - one bad lookup doesn't stop the run
                log.warning("%s %s: lookup failed (%s)", row["t"], row["name"], type(e).__name__)
                time.sleep(5)  # usually Wikipedia rate limiting: back off
                continue
            time.sleep(0.5)  # be gentle with Wikipedia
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
                       ON CONFLICT (entity_type, entity_id) DO UPDATE SET kind = EXCLUDED.kind, url = EXCLUDED.url, thumb_url = EXCLUDED.thumb_url,
                         source = EXCLUDED.source, source_url = EXCLUDED.source_url,
                         credit = EXCLUDED.credit, license = EXCLUDED.license, match_note = EXCLUDED.match_note, verified_at = now()""",
                    {"t": row["t"], "id": row["id"], "credit": None, "license": None, "width": None, "height": None, **img},
                )
                if row["t"] == "rocket":
                    # an exact photo also replaces a stand-in (row came from the fallback set)
                    cur.execute("UPDATE rocket_vehicles SET image_url = %s WHERE id = %s", (img["url"], row["id"]))
                else:
                    cur.execute("UPDATE agencies SET logo_url = %s WHERE id = %s AND logo_url IS NULL", (img["url"], row["id"]))
    log.info("images: %d of %d filled", found, len(todo))
    return found, len(todo)


CURATED = __import__("pathlib").Path(__file__).resolve().parents[4] / "data" / "seeds" / "rocket_images_curated.json"


def apply_curated(dry_run: bool = False) -> int:
    """Hand-picked, licence-checked Wikimedia Commons photos for rockets every
    automatic search missed (data/seeds/rocket_images_curated.json). kind
    'exact' is a photo of that rocket; 'fallback' is a close stand-in the
    automatic search may still upgrade. Fill-only."""
    import json

    from src.db.pool import cursor

    if not CURATED.exists():
        return 0
    done = 0
    for item in json.loads(CURATED.read_text()):
        kind = "photo" if item["kind"] == "exact" else "fallback"
        with cursor() as cur:
            cur.execute("SELECT id FROM rocket_vehicles WHERE name = %s AND coalesce(image_url, '') = ''", (item["name"],))
            ids = [r["id"] for r in cur.fetchall()]
            for rid in ids:
                done += 1
                log.info("rocket %s ← curated %s (%s)", item["name"], item["kind"], item["license"])
                if dry_run:
                    continue
                cur.execute(
                    """INSERT INTO entity_images (entity_type, entity_id, kind, url, source, source_url, credit, license, match_note)
                       VALUES ('rocket', %s, %s, %s, 'Wikimedia Commons (curated)', %s, %s, %s, %s)
                       ON CONFLICT (entity_type, entity_id) DO NOTHING""",
                    (rid, kind, item["url"], item["page"], item["credit"] or None, item["license"], item["note"]),
                )
                cur.execute("UPDATE rocket_vehicles SET image_url = %s WHERE id = %s AND coalesce(image_url, '') = ''", (item["url"], rid))
    log.info("curated images: %d filled", done)
    return done


WIKIDATA = "https://www.wikidata.org/w/api.php"
# Commons logo files for agencies Wikidata can't match by name (subsidiaries
# whose parent's logo is the right one, or a differently named Wikidata item).
CURATED_LOGOS = {
    "Lockheed Space Operations Company": "Lockheed Martin logo (2011–2022).svg",
    "Lockheed Martin Space Operations": "Lockheed Martin logo (2011–2022).svg",
    "Israel Aerospace Industries": "Iai mlm logo.jpg",
    "Antrix Corporation Limited": "Antrix Corporation.svg",
}


def _commons_path(filename: str) -> str:
    from urllib.parse import quote
    return f"https://commons.wikimedia.org/wiki/Special:FilePath/{quote(filename.replace(' ', '_'))}?width=512"


def _wd_logo(client: httpx.Client, name: str) -> tuple[str, str] | None:
    """(Commons file, how) from Wikidata: the item whose label or alias is
    exactly `name`, its logo (P154), else its official successor's (P1366)."""
    def claims(q: str, p: str) -> list[dict[str, Any]]:
        return client.get(WIKIDATA, params={"action": "wbgetclaims", "entity": q, "property": p, "format": "json"}).json().get("claims", {}).get(p, [])

    found = client.get(WIKIDATA, params={"action": "wbsearchentities", "search": name, "language": "en", "limit": 5, "format": "json"}).json()
    for e in found.get("search", []):
        names = [e.get("label", "").lower(), *(a.lower() for a in e.get("aliases", []))]
        if name.lower() not in names:
            continue
        logo = claims(e["id"], "P154")
        if logo:
            return logo[0]["mainsnak"]["datavalue"]["value"], f"Wikidata {e['id']} logo"
        for succ in claims(e["id"], "P1366")[:1]:
            q2 = succ["mainsnak"].get("datavalue", {}).get("value", {}).get("id")
            logo = claims(q2, "P154") if q2 else []
            if logo:
                return logo[0]["mainsnak"]["datavalue"]["value"], f"logo of successor {q2} (Wikidata {e['id']})"
        return None
    return None


def fill_agency_logos(dry_run: bool = False) -> tuple[int, int, dict]:
    """Logos for launching agencies still without one: hand-picked Commons file,
    else Wikidata (own logo, then official successor's). Fill-only."""
    from src.db.pool import cursor

    with cursor() as cur:
        cur.execute("""SELECT id, name FROM agencies a WHERE coalesce(logo_url, '') = ''
                         AND EXISTS (SELECT 1 FROM launch_events l WHERE l.agency_id = a.id)""")
        todo = cur.fetchall()
    filled = []
    with httpx.Client(headers=HEADERS, timeout=20, follow_redirects=True) as client:
        for row in todo:
            try:
                hit = (CURATED_LOGOS[row["name"]], "hand-picked") if row["name"] in CURATED_LOGOS else _wd_logo(client, row["name"])
            except Exception as e:  # noqa: BLE001 - one bad lookup doesn't stop the run
                log.warning("agency %s: Wikidata lookup failed (%s)", row["name"], type(e).__name__)
                hit = None
            time.sleep(0.3)
            if not hit:
                continue
            file, how = hit
            url = _commons_path(file)
            filled.append(row["name"])
            log.info("agency %s ← %s (%s)", row["name"], file, how)
            if dry_run:
                continue
            with cursor() as cur:
                cur.execute(
                    """INSERT INTO entity_images (entity_type, entity_id, kind, url, source, source_url, match_note)
                       VALUES ('agency', %s, 'logo', %s, 'Wikimedia Commons via Wikidata', %s, %s)
                       ON CONFLICT (entity_type, entity_id) DO NOTHING""",
                    (row["id"], url, f"https://commons.wikimedia.org/wiki/File:{file.replace(' ', '_')}", how),
                )
                cur.execute("UPDATE agencies SET logo_url = %s WHERE id = %s AND coalesce(logo_url, '') = ''", (url, row["id"]))
    log.info("agency logos: %d of %d filled", len(filled), len(todo))
    return 0, len(filled), {"filled": filled, "missing_before": len(todo)}


def fill_fallbacks(dry_run: bool = False) -> dict[str, Any]:
    """Stand-in photos for rockets the exact search can't illustrate, best first:
      1. a photo of one of this rocket's own launches (it IS this rocket);
      2. the photo of the most-flown sibling in the same family that has a real one;
      3. the family's Wikipedia lead photo.
    Stored with kind='fallback' so run() keeps looking for an exact photo and
    replaces it when found. Fill-only: never touches a rocket with a photo."""
    from src.db.pool import cursor

    curated = apply_curated(dry_run)  # hand-picked photos beat any stand-in
    counts = {"launch": 0, "family": 0, "family-page": 0}
    with cursor() as cur:
        cur.execute(
            """SELECT r.id, r.name, f.name AS family,
                      (SELECT le.image_url FROM launch_events le
                        WHERE le.rocket_id = r.id AND coalesce(le.image_url, '') <> ''
                        ORDER BY le.launch_time DESC NULLS LAST LIMIT 1) AS launch_img,
                      (SELECT s.image_url || '|' || s.name FROM rocket_vehicles s
                        WHERE s.family_id = r.family_id AND s.id <> r.id AND coalesce(s.image_url, '') <> ''
                          AND NOT EXISTS (SELECT 1 FROM entity_images e WHERE e.entity_type = 'rocket'
                                          AND e.entity_id = s.id AND e.kind = 'fallback')
                        ORDER BY s.total_launches DESC NULLS LAST LIMIT 1) AS sibling
                 FROM rocket_vehicles r LEFT JOIN rocket_families f ON f.id = r.family_id
                WHERE coalesce(r.image_url, '') = ''"""
        )
        todo = cur.fetchall()

    family_cache: dict[str, dict[str, Any] | None] = {}
    with httpx.Client(headers=HEADERS, timeout=20, follow_redirects=True) as client:
        for row in todo:
            img: dict[str, Any] | None = None
            if row["launch_img"]:
                img = {"url": row["launch_img"], "source": "Launch Library 2", "source_url": None,
                       "match_note": "photo of one of this rocket's own launches"}
                how = "launch"
            elif row["sibling"]:
                url, sib = row["sibling"].split("|", 1)
                img = {"url": url, "source": "Orbica (family photo)", "source_url": None,
                       "match_note": f"same family ({row['family']}): photo of {sib}"}
                how = "family"
            elif row["family"]:
                fam = row["family"]
                if fam not in family_cache:
                    try:
                        family_cache[fam] = find_image(client, "rocket", fam)
                        time.sleep(0.5)
                    except Exception as e:  # noqa: BLE001
                        log.warning("family %s: lookup failed (%s)", fam, type(e).__name__)
                        family_cache[fam] = None
                found = family_cache[fam]
                if found:
                    img = {**found, "match_note": f"{fam} family photo from Wikipedia"}
                    how = "family-page"
            if not img:
                continue
            counts[how] += 1
            log.info("rocket %s ← %s (%s)", row["name"], how, img["match_note"])
            if dry_run:
                continue
            with cursor() as cur:
                cur.execute(
                    """INSERT INTO entity_images (entity_type, entity_id, kind, url, thumb_url, source, source_url, credit, license, match_note)
                       VALUES ('rocket', %(id)s, 'fallback', %(url)s, %(thumb_url)s, %(source)s, %(source_url)s, %(credit)s, %(license)s, %(match_note)s)
                       ON CONFLICT (entity_type, entity_id) DO NOTHING""",
                    {"id": row["id"], "thumb_url": None, "credit": None, "license": None, **img},
                )
                cur.execute("UPDATE rocket_vehicles SET image_url = %s WHERE id = %s AND coalesce(image_url, '') = ''",
                            (img["url"], row["id"]))
    total = sum(counts.values())
    log.info("fallback images: %d of %d filled %s", total, len(todo), counts)
    return {"updated": total + curated, "details": {**counts, "curated": curated, "missing_before": len(todo)}}


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    p = argparse.ArgumentParser(prog="python -m src.seed.images")
    p.add_argument("--limit", type=int, default=200)
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--ai", action="store_true", help="Gemini web search for rockets Wikipedia can't illustrate")
    p.add_argument("--fallbacks", action="store_true", help="after the search, fill the rest with launch/family stand-in photos")
    a = p.parse_args(argv)
    run(a.limit, a.dry_run, a.ai)
    if a.fallbacks:
        fill_fallbacks(a.dry_run)
        fill_agency_logos(a.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main())
