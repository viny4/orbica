"""Parsing LL2 flight timelines and boosters."""
from __future__ import annotations

import pytest

from src.seed.flight_details import booster_rows, iso_duration_seconds, timeline_rows
from src.seed.mappers import launch_row


@pytest.mark.parametrize(
    "value,seconds",
    [("-PT38M", -2280), ("P0D", 0), ("PT2M26S", 146), ("PT1M7S", 67), ("-PT45S", -45),
     ("PT1H2M3.5S", 3724), ("-P1DT2H", -93600), ("", None), (None, None), ("garbage", None), ("P", None)],
)
def test_iso_duration_seconds(value, seconds):
    assert iso_duration_seconds(value) == seconds


LAUNCH = {
    "id": "6f1d8b9e-0000-4000-8000-000000000000",
    "name": "Falcon 9 Block 5 | USSF-627",
    "net": "2026-11-12T04:36:30Z",
    "timeline": [
        {"relative_time": "-PT38M", "type": {"abbrev": "GO for Prop Load", "description": "Launch director verifies go"}},
        {"relative_time": "P0D", "type": {"abbrev": "Liftoff", "description": "First upwards movement"}},
        {"relative_time": "PT2M26S", "type": {"abbrev": "MECO", "description": "Cut-off of the main engine"}},
        {"relative_time": "bad", "type": {"abbrev": "Broken"}},
    ],
    "rocket": {
        "launcher_stage": [
            {
                "type": "Core", "reused": True, "launcher_flight_number": 3, "turn_around_time_days": 41,
                "launcher": {"serial_number": "B1049", "flights": 11},
                "landing": {"attempt": True, "success": True, "description": "Landed on OCISLY.",
                            "location": {"name": "Of Course I Still Love You"},
                            "type": {"abbrev": "ASDS", "name": "Autonomous Spaceport Drone Ship"}},
            }
        ]
    },
    "mission_patches": [{"image_url": "https://example.test/patch.png"}],
    "vid_urls": [{"url": "https://youtu.be/x", "title": "Webcast", "publisher": {"name": "SpaceX"}, "live": True}],
    "probability": -1,
    "pad": {"latitude": "28.56", "longitude": "-80.57"},
}


def test_timeline_rows_keep_order_and_skip_unparseable():
    rows = timeline_rows(LAUNCH)
    assert [(r[1], r[2]) for r in rows] == [(-2280, "GO for Prop Load"), (0, "Liftoff"), (146, "MECO")]
    assert [r[0] for r in rows] == [0, 1, 2]  # seq stays contiguous


def test_booster_rows_carry_landing():
    (row,) = booster_rows(LAUNCH)
    assert row[1:7] == ("Core", "B1049", 3, 11, True, 41)
    assert row[7:12] == (True, True, "ASDS", "Autonomous Spaceport Drone Ship", "Of Course I Still Love You")


def test_launch_row_maps_flight_extras():
    row = launch_row(LAUNCH, None, None, None)
    assert row["mission_patch_url"] == "https://example.test/patch.png"
    assert '"publisher": "SpaceX"' in row["webcasts"]
    assert row["weather_probability"] is None  # LL2's -1 means unknown
    assert (row["pad_lat"], row["pad_lng"]) == (28.56, -80.57)


def test_empty_launch_has_no_details():
    assert timeline_rows({}) == [] and booster_rows({}) == []


def test_store_writes_each_launch_once_when_listed_twice(monkeypatch):
    """LL2 paging can return the same launch twice in one sync; its boosters
    must be inserted once, not twice (duplicate launch_boosters_pkey)."""
    from contextlib import contextmanager

    from src.seed import flight_details

    calls: list[tuple[str, list]] = []

    class FakeCursor:
        def execute(self, sql, params=None):
            pass

        def executemany(self, sql, rows):
            calls.append((sql.split()[2], list(rows)))

    @contextmanager
    def fake_cursor():
        yield FakeCursor()

    monkeypatch.setattr(flight_details, "cursor", fake_cursor)
    events, boosters = flight_details.store([("id-1", LAUNCH), ("id-1", LAUNCH)])
    assert boosters == len(booster_rows(LAUNCH))
    assert events == len(timeline_rows(LAUNCH))
    for _table, rows in calls:
        keys = [(r[0], r[1]) for r in rows]  # (launch_id, seq) — the primary key
        assert len(keys) == len(set(keys))
