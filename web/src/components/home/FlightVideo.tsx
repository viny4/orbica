// "Watch a launch" on the homepage: a recent flight's real webcast beside its
// timeline (LaunchPlayer), playing muted from lift-off once scrolled to.

import Link from "next/link";
import type { HomeBriefing } from "@/lib/api";
import { LaunchPlayer } from "@/components/launches/LaunchPlayer";
import { youTubeId } from "@/lib/youtube";

type Flight = NonNullable<HomeBriefing["featured_flight"]>;

export function FlightVideo({ flight }: { flight: Flight }) {
  const video = flight.video!;
  const id = youTubeId(video.url)!;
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
            {flight.rocket.name} · {year} · the real webcast — tap any moment of the flight to jump to it
          </p>
        </div>
        <Link href={`/launches/${flight.id}`} className="btn btn-secondary">
          Full mission story →
        </Link>
      </div>
      <div className="mt-8">
        <LaunchPlayer videoId={id} title={video.title ?? `${flight.name} webcast`} liftoffS={video.liftoff_s} events={flight.timeline ?? []} autoplay />
      </div>
    </section>
  );
}
