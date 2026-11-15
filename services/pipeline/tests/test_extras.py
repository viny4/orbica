"""Mapping Launch Library 2 / SatNOGS records into the extra-data tables."""
from __future__ import annotations

from src.seed.extras import astronaut_row, docking_row, program_row, station_row, transmitter_row


def test_astronaut_row_maps_nested_fields():
    row = astronaut_row({
        "id": 7, "name": "Sunita Williams", "status": {"name": "Active"}, "agency": {"name": "NASA", "abbrev": "NASA"},
        "nationality": [{"name": "United States", "nationality_name": "American"}], "image": {"image_url": "https://x/a.jpg"},
        "in_space": True, "flights_count": 3, "date_of_birth": "1965-09-19",
    })
    assert row["slug"] == "sunita-williams-7"
    assert (row["status"], row["agency_abbrev"], row["nationality"], row["image_url"]) == ("Active", "NASA", "American", "https://x/a.jpg")
    assert row["in_space"] is True and row["date_of_birth"] == "1965-09-19"


def test_station_docking_program_rows():
    assert station_row({"id": 4, "name": "ISS", "status": {"name": "Active"}, "owners": [{"name": "NASA"}, {"name": "ESA"}], "orbit": "Low Earth Orbit"})["owners"] == "ESA, NASA"
    d = docking_row({"id": 9, "docking": "2026-01-01T00:00:00Z", "space_station_target": {"name": "ISS"}, "flight_vehicle_chaser": {"spacecraft": {"name": "Crew Dragon Endurance"}}})
    assert (d["station"], d["chaser"]) == ("ISS", "Crew Dragon Endurance")
    assert program_row({"id": 2, "name": "Artemis", "agencies": [{"name": "NASA"}]})["slug"] == "artemis-2"


def test_transmitter_row_requires_ids():
    assert transmitter_row({"uuid": "u1", "norad_cat_id": 25544, "mode": "FM", "downlink_low": 145800000})["mode"] == "FM"
    assert transmitter_row({"uuid": "u2"}) is None
