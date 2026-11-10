"""Post-sync data health thresholds."""
from __future__ import annotations

from src.sync.health import Metrics, evaluate


def _healthy(**overrides) -> Metrics:
    base = dict(
        satellites=28_149,
        fresh_tle_satellites=16_792,
        upcoming_launches=477,
        recent_articles=24,
        space_weather_age_hours=6.0,
    )
    base.update(overrides)
    return Metrics(**base)


def test_normal_numbers_are_healthy():
    assert evaluate(_healthy(), previous_satellites=28_100) == []


def test_first_run_has_no_previous_count():
    assert evaluate(_healthy(), previous_satellites=None) == []


def test_small_catalogue_wobble_is_tolerated():
    assert evaluate(_healthy(satellites=27_800), previous_satellites=28_149) == []


def test_large_satellite_drop_is_flagged():
    problems = evaluate(_healthy(satellites=3_000), previous_satellites=28_149)
    assert len(problems) == 1 and "dropped" in problems[0]


def test_truncated_tle_feed_is_flagged():
    problems = evaluate(_healthy(fresh_tle_satellites=2_500), previous_satellites=None)
    assert any("TLE" in p for p in problems)


def test_empty_launch_feed_is_flagged():
    problems = evaluate(_healthy(upcoming_launches=0), previous_satellites=None)
    assert any("upcoming launches" in p for p in problems)


def test_stale_or_missing_space_weather_is_flagged():
    assert evaluate(_healthy(space_weather_age_hours=30.0), None)
    assert evaluate(_healthy(space_weather_age_hours=None), None)


def test_every_problem_is_reported_not_just_the_first():
    bad = _healthy(fresh_tle_satellites=0, upcoming_launches=0, recent_articles=0)
    assert len(evaluate(bad, previous_satellites=None)) == 3
