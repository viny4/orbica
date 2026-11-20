from src.ops import audit, log as opslog


def test_fingerprint_ignores_numbers_and_ids():
    a = opslog.fingerprint("sync.yml", "job x failed after 31 s on 1de655f6-f0d5-4a42-b91e-adbaafed31ef")
    b = opslog.fingerprint("sync.yml", "job x failed after 7 s on 2aa655f6-f0d5-4a42-b91e-adbaafed31ef")
    assert a == b and a != opslog.fingerprint("sync.yml", "job y failed")


def test_iss_tle_propagates_to_low_earth_orbit():
    l1 = "1 25544U 98067A   26324.50000000  .00016717  00000-0  30000-3 0  9990"
    l2 = "2 25544  51.6400 200.0000 0005000  90.0000 270.0000 15.50000000 10000"
    from datetime import datetime, timezone
    r = audit.propagate(l1, l2, datetime(2026, 11, 20, 12, tzinfo=timezone.utc))
    alt = (r[0] ** 2 + r[1] ** 2 + r[2] ** 2) ** 0.5 - 6378
    assert 380 < alt < 450
    assert 380 < audit.perigee_km(l2) < 440


def test_geodetic_round_trip_scale():
    x, y, z = audit.geodetic_to_ecef(0, 0, 0)
    assert abs(x - 6378.137) < 1e-6 and abs(y) < 1e-9 and abs(z) < 1e-9
