"""Space-Track.org client — authenticated SATCAT access.

Space-Track rate-limits hard (≤30 req/min, ≤300 req/hr) and asks clients to pull
in bulk rather than per-object, so we fetch the whole SATCAT in ONE query and
match locally. Credentials come from SPACE_TRACK_USER / SPACE_TRACK_PASS.
"""
from __future__ import annotations

import logging

import httpx

from src.config import settings

log = logging.getLogger("spacetrack")

BASE = "https://www.space-track.org"


class SpaceTrackClient:
    def __init__(self) -> None:
        self._c = httpx.Client(timeout=120.0, follow_redirects=True,
                               headers={"User-Agent": "orbica/0.1"})
        self._authed = False

    def __enter__(self) -> "SpaceTrackClient":
        self.login()
        return self

    def __exit__(self, *_e: object) -> None:
        self._c.close()

    def login(self) -> None:
        if not settings.space_track_user or not settings.space_track_pass:
            raise RuntimeError("SPACE_TRACK_USER / SPACE_TRACK_PASS not set in .env")
        r = self._c.post(
            f"{BASE}/ajaxauth/login",
            data={"identity": settings.space_track_user, "password": settings.space_track_pass},
        )
        r.raise_for_status()
        if "failed" in r.text.lower():
            raise RuntimeError("Space-Track login failed — check credentials")
        self._authed = True
        log.info("Space-Track login OK")

    def gp(self, norad_ids: list[int], batch: int = 500) -> list[dict]:
        """Newest element set (GP class) for specific objects, in bulk: one
        query per `batch` ids. Each row has NORAD_CAT_ID, TLE_LINE0..2, EPOCH
        and DECAY_DATE (set once the object has re-entered)."""
        if not self._authed:
            self.login()
        rows: list[dict] = []
        for i in range(0, len(norad_ids), batch):
            ids = ",".join(str(n) for n in norad_ids[i:i + batch])
            r = self._c.get(f"{BASE}/basicspacedata/query/class/gp/NORAD_CAT_ID/{ids}/format/json")
            r.raise_for_status()
            rows.extend(r.json())
            if i + batch < len(norad_ids):
                import time
                time.sleep(3)  # stay far below 30 requests/min
        log.info("Space-Track GP: %d element sets for %d ids", len(rows), len(norad_ids))
        return rows

    def satcat_for(self, norad_ids: list[int], batch: int = 500) -> list[dict]:
        """SATCAT rows (DECAY, CURRENT, OBJECT_NAME…) for specific objects."""
        if not self._authed:
            self.login()
        rows: list[dict] = []
        for i in range(0, len(norad_ids), batch):
            ids = ",".join(str(n) for n in norad_ids[i:i + batch])
            r = self._c.get(f"{BASE}/basicspacedata/query/class/satcat/NORAD_CAT_ID/{ids}/format/json")
            r.raise_for_status()
            rows.extend(r.json())
        return rows

    def satcat(self) -> list[dict]:
        """The full satellite catalogue: NORAD id, decay date, RCS size, etc.

        One bulk query (the catalogue is ~60k rows). Returns the latest record
        per object (CURRENT='Y').
        """
        if not self._authed:
            self.login()
        url = (
            f"{BASE}/basicspacedata/query/class/satcat/CURRENT/Y/"
            "orderby/NORAD_CAT_ID asc/format/json"
        )
        r = self._c.get(url)
        r.raise_for_status()
        rows = r.json()
        log.info("Space-Track SATCAT: %d records", len(rows))
        return rows
