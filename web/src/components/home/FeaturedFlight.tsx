"use client";

// "Watch a launch": the most recent successful flight with a recorded
// timeline, replayed on the ascent display as soon as it scrolls into view.

import Link from "next/link";
import type { HomeBriefing } from "@/lib/api";
import { lazyClient } from "@/lib/lazyClient";

const LaunchSequence = lazyClient(
  () => import("@/components/rockets/LaunchSequence"),
  () => <div className="aspect-[16/9] w-full animate-pulse border border-line bg-surface" />,
);

export function FeaturedFlight({ flight }: { flight: NonNullable<HomeBriefing["featured_flight"]> }) {
  const events = (flight.timeline ?? []).map((e) => ({ t: e.t, abbrev: e.abbrev, description: e.description }));
  const year = new Date(flight.launch_time).getUTCFullYear();
  return (
    <section className="shell py-16 sm:py-20" aria-labelledby="flight-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Watch a launch</p>
          <h2 id="flight-title" className="mt-3 text-3xl font-light tracking-tight sm:text-4xl">
            {flight.mission_name || flight.name}
          </h2>
          <p className="mt-2 text-sm text-ink-3">
            {flight.rocket.name} · {year} · replayed from its real flight timeline, {events.length} events from lift-off to orbit
          </p>
        </div>
        <Link href={`/launches/${flight.id}`} className="btn btn-secondary">
          Full mission story →
        </Link>
      </div>
      <div className="mt-8">
        <LaunchSequence spec={flight.rocket} realEvents={events} autoPlay />
      </div>
    </section>
  );
}
