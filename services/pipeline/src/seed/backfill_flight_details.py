"""One-off: fill flight timelines, boosters/landings, patches and webcasts for
past launches (the recurring sync only covers the last 45 days).

LL2's anonymous tier allows ~15 requests an hour, so this fetches one page of
100 detailed launches, stores it, then waits before the next. A full run from
2015 is ~40 pages, about 3 hours. It prints the next offset after every page,
so an interrupted run resumes where it stopped.

Run:  python -m src.seed.backfill_flight_details [--since 2015-01-01] [--offset 0] [--pause 250]
"""
from __future__ import annotations

import argparse
import logging
import time

from src.clients.ll2 import LL2Client
from src.seed import historical_seed as hs

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("backfill.flight")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default="2015-01-01")
    ap.add_argument("--offset", type=int, default=0)
    ap.add_argument("--pause", type=float, default=250.0, help="seconds between pages (rate limit)")
    args = ap.parse_args()

    rocket_by = hs._lookup_ll2_to_id("rocket_vehicles")
    agency_by = hs._lookup_ll2_to_id("agencies")
    site_by = hs._lookup_ll2_to_id("launch_sites")

    offset = args.offset
    totals = {"launches": 0, "timeline_events": 0, "boosters": 0}
    with LL2Client() as client:
        while True:
            params = {"mode": "detailed", "net__gte": args.since, "ordering": "net", "limit": 100, "offset": offset}
            for attempt in range(4):
                try:
                    data = client._get(f"{client.base_url}/launches/", params=params)
                    break
                except Exception as exc:  # 429 or a network blip: wait it out
                    wait = args.pause * (attempt + 1)
                    log.warning("page at offset %d failed (%s); retrying in %.0fs", offset, exc, wait)
                    time.sleep(wait)
            else:
                log.error("giving up at offset %d; resume with --offset %d", offset, offset)
                return
            launches = data.get("results", [])
            if not launches:
                break
            # A dropped database connection (e.g. the machine slept and the
            # server closed the idle socket) shouldn't end the run: the pool
            # discards the broken connection, so retrying gets a fresh one.
            for attempt in range(3):
                try:
                    _added, _updated, details = hs.store_launch_batch(launches, rocket_by, agency_by, site_by)
                    break
                except Exception as exc:
                    if attempt == 2:
                        log.error("storing offset %d failed (%s); resume with --offset %d", offset, exc, offset)
                        return
                    log.warning("storing offset %d failed (%s); retrying in 15s", offset, exc)
                    time.sleep(15)
            totals["launches"] += len(launches)
            totals["timeline_events"] += details["timeline_events"]
            totals["boosters"] += details["boosters"]
            offset += len(launches)
            log.info(
                "stored %d launches up to %s (%d timeline events, %d boosters); next --offset %d of %s",
                len(launches), launches[-1].get("net", "?")[:10], details["timeline_events"], details["boosters"],
                offset, data.get("count"),
            )
            if not data.get("next"):
                break
            time.sleep(args.pause)
    log.info("done: %s", totals)


if __name__ == "__main__":
    main()
