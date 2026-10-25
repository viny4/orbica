"""Enrich satellites with Space-Track SATCAT data: decay dates, RCS size class,
and the COSPAR designator + launch date that link a new object to its launch.

One bulk SATCAT download, matched to our catalogue by NORAD id. Fills only NULLs
(so curated/UCS values always win) and is idempotent — safe on every sync.

Run:  python -m src.seed.enrich_spacetrack
"""
from __future__ import annotations

import logging

from src.clients.spacetrack import SpaceTrackClient
from src.db.pool import cursor

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("spacetrack-enrich")

# RCS (radar cross-section) size class → an honest physical-size descriptor.
_RCS_LABEL = {
    "SMALL": "Small (RCS < 0.1 m²)",
    "MEDIUM": "Medium (RCS 0.1–1 m²)",
    "LARGE": "Large (RCS > 1 m²)",
}


def _date(s: str | None) -> str | None:
    return s[:10] if s and len(s) >= 10 else None


def enrich() -> dict:
    with SpaceTrackClient() as st:
        rows = st.satcat()

    payload = []
    for r in rows:
        norad = r.get("NORAD_CAT_ID")
        try:
            norad = int(norad)
        except (TypeError, ValueError):
            continue
        decay = _date(r.get("DECAY"))
        dim = _RCS_LABEL.get((r.get("RCS_SIZE") or "").strip().upper())
        cospar = (r.get("INTLDES") or "").strip() or None
        launch = _date(r.get("LAUNCH"))
        if decay or dim or cospar or launch:
            payload.append((norad, decay, dim, cospar, launch))
    log.info("SATCAT records carrying decay/size/launch: %d", len(payload))

    with cursor() as cur:
        cur.execute(
            "CREATE TEMP TABLE st(norad int PRIMARY KEY, decay date, dim text, cospar text, launch date) ON COMMIT DROP"
        )
        with cur.copy("COPY st(norad, decay, dim, cospar, launch) FROM STDIN") as cp:
            for row in payload:
                cp.write_row(row)
        # cospar_id is UNIQUE: never claim a designator another row already holds,
        # or one bad catalogue row would abort the whole update.
        cur.execute(
            """
            UPDATE st SET cospar = NULL
            WHERE EXISTS (SELECT 1 FROM satellites x WHERE x.cospar_id = st.cospar AND x.norad_id <> st.norad)
            """
        )
        # Fill only what's empty; correct status to 'decayed' when a decay date exists.
        # COSPAR + launch date are what link a new satellite to its launch.
        cur.execute(
            """
            UPDATE satellites s SET
              reentry_date = COALESCE(s.reentry_date, st.decay),
              dimensions   = COALESCE(NULLIF(s.dimensions, ''), st.dim),
              cospar_id    = COALESCE(s.cospar_id, st.cospar),
              launch_date  = COALESCE(s.launch_date, st.launch),
              launch_year  = COALESCE(s.launch_year, EXTRACT(YEAR FROM st.launch)::int),
              status       = CASE WHEN st.decay IS NOT NULL THEN 'decayed' ELSE s.status END
            FROM st
            WHERE s.norad_id = st.norad
              AND ((s.reentry_date IS NULL AND st.decay IS NOT NULL)
                   OR ((s.dimensions IS NULL OR s.dimensions = '') AND st.dim IS NOT NULL)
                   OR (s.cospar_id IS NULL AND st.cospar IS NOT NULL)
                   OR (s.launch_date IS NULL AND st.launch IS NOT NULL)
                   OR (st.decay IS NOT NULL AND s.status <> 'decayed'))
            """
        )
        updated = cur.rowcount
    log.info("space-track enrich: %d satellites updated", updated)
    return {"updated": updated}


if __name__ == "__main__":
    print(enrich())
