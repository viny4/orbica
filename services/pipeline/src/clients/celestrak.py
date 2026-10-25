"""CelesTrak client — fetches GP element sets for live satellites.

CelesTrak groups satellites (active, starlink, gps-ops, etc.). We pull the OMM
JSON format and render each record as a (name, norad_id, line1, line2) TLE.

Why not FORMAT=tle: catalog numbers passed 99999 in mid-2026, and the TLE text
output silently omits every object that doesn't fit five digits — so no
satellite launched since June was ever ingested. OMM carries all of them;
sgp4's exporter writes six-digit numbers in Alpha-5 (100829 → "A0829").
Docs: https://celestrak.org/NORAD/documentation/gp-data-formats.php
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Iterator

import httpx
from sgp4 import exporter, omm
from sgp4.api import Satrec

from src.clients.http_retry import http_retry
from src.config import settings

log = logging.getLogger("celestrak")


@dataclass(frozen=True)
class TLE:
    name: str
    norad_id: int
    line1: str
    line2: str


class CelesTrakClient:
    def __init__(self, base_url: str | None = None) -> None:
        self.base_url = (base_url or settings.celestrak_base_url).rstrip("/")
        self._client = httpx.Client(
            headers={"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"},
            timeout=settings.request_timeout_s,
            follow_redirects=True,
        )

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "CelesTrakClient":
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    # Transient errors only (429/5xx/network), honouring Retry-After — see http_retry.
    @http_retry(attempts=5, cap=60)
    def _get_json(self, params: dict[str, str]) -> list[dict]:
        url = f"{self.base_url}/NORAD/elements/gp.php"
        resp = self._client.get(url, params=params)
        resp.raise_for_status()
        return resp.json()

    def group(self, group: str = "active") -> Iterator[TLE]:
        """Yield TLEs for a CelesTrak GROUP (active, starlink, gps-ops, ...)."""
        yield from self._omm_to_tles(self._get_json({"GROUP": group, "FORMAT": "json"}))

    @staticmethod
    def _omm_to_tles(records: list[dict]) -> Iterator[TLE]:
        for rec in records:
            try:
                sat = Satrec()
                omm.initialize(sat, rec)
                line1, line2 = exporter.export_tle(sat)
            except (KeyError, ValueError) as exc:
                log.warning("skipping malformed OMM record %s: %s", rec.get("NORAD_CAT_ID"), exc)
                continue
            yield TLE(
                name=(rec.get("OBJECT_NAME") or "").strip(),
                norad_id=int(rec["NORAD_CAT_ID"]),
                line1=line1,
                line2=line2,
            )
