"""Reliability behaviour of the sync: what gets retried, and what gets counted."""
from __future__ import annotations

import httpx
import pytest

from src.clients import http_retry as hr
from src.seed import mappers as m
from src.seed.historical_seed import _tally


def _status_error(code: int, headers: dict | None = None) -> httpx.HTTPStatusError:
    req = httpx.Request("GET", "https://example.test/x")
    return httpx.HTTPStatusError("boom", request=req, response=httpx.Response(code, headers=headers or {}, request=req))


@pytest.mark.parametrize("code,expected", [(429, True), (500, True), (503, True), (408, True), (400, False), (401, False), (403, False), (404, False)])
def test_only_transient_statuses_are_retried(code, expected):
    assert hr.is_transient(_status_error(code)) is expected


def test_network_errors_are_transient():
    assert hr.is_transient(httpx.ConnectTimeout("t"))
    assert not hr.is_transient(ValueError("bug"))


def test_retry_after_parsing():
    assert hr.retry_after_seconds(httpx.Response(429, headers={"Retry-After": "7"})) == 7
    assert hr.retry_after_seconds(httpx.Response(429)) is None
    assert hr.retry_after_seconds(httpx.Response(429, headers={"Retry-After": "soon"})) is None
    # HTTP-date in the past clamps to zero rather than going negative.
    assert hr.retry_after_seconds(httpx.Response(503, headers={"Retry-After": "Wed, 21 Oct 2015 07:28:00 GMT"})) == 0


@pytest.fixture
def no_sleep(monkeypatch):
    # tenacity sleeps via time.sleep; make retries instant.
    monkeypatch.setattr("tenacity.nap.time.sleep", lambda _s: None)


def _flaky(codes: list[int]):
    calls = {"n": 0}

    @hr.http_retry(attempts=5)
    def fetch():
        code = codes[min(calls["n"], len(codes) - 1)]
        calls["n"] += 1
        if code >= 400:
            raise _status_error(code)
        return "ok"

    return fetch, calls


def test_permanent_error_fails_fast(no_sleep):
    fetch, calls = _flaky([403])
    with pytest.raises(httpx.HTTPStatusError):
        fetch()
    assert calls["n"] == 1  # used to be 5 attempts (~3 min of backoff)


def test_transient_error_recovers(no_sleep):
    fetch, calls = _flaky([503, 429, 200])
    assert fetch() == "ok"
    assert calls["n"] == 3


def test_retries_are_bounded(no_sleep):
    fetch, calls = _flaky([500])
    with pytest.raises(httpx.HTTPStatusError):
        fetch()
    assert calls["n"] == 5


def test_vehicle_row_carries_thumbnail_and_attribution():
    cfg = {
        "id": 164,
        "name": "Falcon 9",
        "image": {
            "image_url": "https://thespacedevs-dev.nyc3.digitaloceanspaces.com/media/images/f9.jpeg",
            "thumbnail_url": "https://thespacedevs-dev.nyc3.digitaloceanspaces.com/media/images/f9_thumb.jpeg",
            "credit": "SpaceX",
            "license": {"name": "CC BY-NC 2.0", "link": "https://creativecommons.org/licenses/by-nc/2.0/"},
        },
    }
    row = m.vehicle_row(cfg, None)
    # Dev-bucket URLs are rewritten to the reliable prod CDN, thumbnails too.
    assert row["thumbnail_url"].startswith("https://thespacedevs-prod.")
    assert row["image_credit"] == "SpaceX"
    assert row["image_license_name"] == "CC BY-NC 2.0"
    assert row["image_license_url"].endswith("/by-nc/2.0/")


def test_vehicle_row_without_image_is_null_safe():
    row = m.vehicle_row({"id": 1, "name": "X"}, None)
    assert row["thumbnail_url"] is None and row["image_credit"] is None


def test_tally_reports_unchanged_separately():
    rows = [{"name": "a"}, {"name": "b"}, {"name": "c"}]
    added, updated, details = _tally(rows, [("1", "inserted"), ("2", "updated"), (None, "unchanged")])
    assert (added, updated, details["unchanged"]) == (1, 1, 1)
    assert details["added_items"] == ["a"] and details["updated_items"] == ["b"]


def _run_refresh(monkeypatch, failures: dict[str, Exception]):
    """Run refresh.main with every step stubbed; return the TLE groups fetched
    and the (job, status) pairs logged."""
    from src.db import pool
    from src.seed import (
        articles, enrich_derived, enrich_rocket_specs, enrich_satellites, enrich_spacetrack,
        enrich_wikidata_images, extras, historical_seed, images, link_launches, satellites_seed,
    )
    from src.sync import refresh

    fetched, logged = [], []

    def seed_group(group):
        fetched.append(group)
        if group in failures:
            raise failures[group]
        return 0

    monkeypatch.setattr(refresh, "log_sync", lambda job, status, *a, **k: logged.append((job, status)))
    monkeypatch.setattr(satellites_seed, "seed_group", seed_group)
    monkeypatch.setattr(historical_seed, "main", lambda **k: {})
    for mod, fn in [
        (satellites_seed, "prune_tle_snapshots"), (link_launches, "link"), (enrich_satellites, "fill_active"),
        (satellites_seed, "derive_constellation_specs"), (enrich_derived, "enrich"),
        (historical_seed, "derive_pad_operators"), (enrich_rocket_specs, "enrich"),
        (enrich_spacetrack, "enrich"), (enrich_wikidata_images, "enrich"),
        (articles, "ingest"), (pool, "refresh_year_summary"),
        # steps added later; unstubbed they hit the network and the database
        (satellites_seed, "fill_missing_slugs"), (extras, "sync_ll2_extras"), (extras, "sync_transmitters"),
        (extras, "sync_kp_forecast"), (extras, "snapshot_notable_tles"), (images, "run"),
        (images, "fill_fallbacks"), (images, "fill_agency_logos"), (satellites_seed, "fill_missing_tles"),
        (link_launches, "resolve_overdue_upcoming"),
    ]:
        monkeypatch.setattr(mod, fn, lambda *a, **k: 0)
    refresh.main()
    return fetched, logged


def test_unreachable_celestrak_skips_remaining_groups(monkeypatch):
    fetched, logged = _run_refresh(monkeypatch, {"active": httpx.ConnectTimeout("t")})
    assert fetched == ["active"]
    assert ("tle-kuiper", "skipped") in logged


def test_celestrak_403_still_tries_other_groups(monkeypatch):
    # 403 is per-file: on 2026-10-23 only active/starlink were refused.
    fetched, logged = _run_refresh(monkeypatch, {"active": _status_error(403), "starlink": _status_error(403)})
    assert "kuiper" in fetched
    # the refused files are skipped as an upstream problem, not failures
    assert ("tle-active", "skipped") in logged
    assert ("tle-starlink", "skipped") in logged
    assert ("tle-kuiper", "skipped") not in logged
    assert not any(status == "failure" for name, status in logged if name.startswith("tle-"))


def test_omm_renders_six_digit_norad_as_alpha5():
    # CelesTrak's TLE text omits objects past 99999; OMM carries them.
    from sgp4.api import Satrec

    from src.clients.celestrak import CelesTrakClient

    rec = {
        "OBJECT_NAME": "STRIX-12", "OBJECT_ID": "2026-223A", "EPOCH": "2026-10-24T04:44:37.155264",
        "MEAN_MOTION": 15.04050839, "ECCENTRICITY": 0.0014659, "INCLINATION": 37.8647,
        "RA_OF_ASC_NODE": 118.0605, "ARG_OF_PERICENTER": 150.6021, "MEAN_ANOMALY": 209.5565,
        "EPHEMERIS_TYPE": 0, "CLASSIFICATION_TYPE": "U", "NORAD_CAT_ID": 100829,
        "ELEMENT_SET_NO": 999, "REV_AT_EPOCH": 424, "BSTAR": 0.00021802,
        "MEAN_MOTION_DOT": 2.976e-05, "MEAN_MOTION_DDOT": 0,
    }
    (tle,) = CelesTrakClient._omm_to_tles([rec])
    assert (tle.name, tle.norad_id) == ("STRIX-12", 100829)
    assert tle.line1.startswith("1 A0829U") and tle.line2.startswith("2 A0829 ")
    assert Satrec.twoline2rv(tle.line1, tle.line2).satnum == 100829


def test_upstream_outage_is_logged_as_skipped(monkeypatch):
    from src.clients.http_retry import UpstreamUnavailable
    from src.sync import refresh

    logged = []
    monkeypatch.setattr(refresh, "log_sync", lambda job, status, *a, **k: logged.append((job, status)))

    def down():
        raise UpstreamUnavailable("SatNOGS unreachable (HTTPStatusError: 502)")

    assert refresh._step("transmitters", down) is True
    assert logged == [("transmitters", "skipped")]


def test_satnogs_502_becomes_upstream_unavailable(monkeypatch):
    import pytest
    from src.clients.http_retry import UpstreamUnavailable
    from src.seed import extras

    def fetch():
        req = httpx.Request("GET", "https://db.satnogs.org/api/transmitters/")
        raise httpx.HTTPStatusError("502", request=req, response=httpx.Response(502, request=req))

    monkeypatch.setattr(extras, "_fetch_transmitters", fetch)
    with pytest.raises(UpstreamUnavailable):
        extras.sync_transmitters()
