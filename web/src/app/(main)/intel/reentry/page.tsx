export const runtime = "edge";
import type { Metadata } from "next";
import { api } from "@/lib/api";
import { EmptyState, safe } from "@/components/EmptyState";
import { PageHeader, SectionHeader, StatTile } from "@/components/ui";
import { ReentryLadder } from "@/components/intel/ReentryLadder";
import { ReentryRow } from "@/components/intel/Rows";
import { SnapshotBadge, StaleNote } from "@/components/intel/RelTime";
import { expectedReentry, isStarlink, REENTRY_BANDS, REENTRY_LIMIT, snapshotAt } from "@/lib/intel";

export const metadata: Metadata = {
  title: "Reentry Watch: satellites falling back to Earth — Orbica",
  description:
    "Tracked satellites and rocket bodies whose orbits are decaying, lowest first, with a rough date for when each will reenter and burn up.",
};

const BAND_NOTES: Record<string, string> = {
  imminent:
    "Below 180 km the air is thick enough to end an orbit within days. Most of these will burn up completely on the way down.",
  decaying:
    "Drag is steadily lowering these orbits. Expect them down within weeks to a few months, sooner if a solar storm swells the atmosphere.",
  low: "Decay is slow up here, months to a couple of years, unless a storm speeds it up or an operator steers the satellite down.",
};

export default async function ReentryPage() {
  const [items, weather, events] = await Promise.all([
    safe(api.intelReentries(), []),
    safe(api.intelSpaceWeather(), null),
    safe(api.intelEvents(), []),
  ]);
  const snapshot = snapshotAt(weather, events);
  const falling = [...items].sort((a, b) => Number(a.perigee_km) - Number(b.perigee_km));
  const groups = REENTRY_BANDS.map((band) => ({ band, rows: falling.filter((r) => r.status === band.key) })).filter(
    (g) => g.rows.length,
  );
  const lowest = falling[0];
  const lowestDown = lowest ? expectedReentry(lowest.est_days, snapshot) : null;

  return (
    <div>
      <PageHeader
        eyebrow="Space Intelligence · decay"
        title="Reentry Watch"
        meta={
          <span className="font-mono text-[11px] uppercase tracking-[0.2em]">
            <SnapshotBadge iso={snapshot} />
          </span>
        }
        back={{ href: "/intel", label: "Intelligence" }}
      />
      <p className="-mt-6 mb-10 max-w-2xl text-sm font-light leading-relaxed text-ink-3">
        Objects whose lowest point has sunk below 400 km, where the thin upper atmosphere is dragging them down, lowest
        first. The lower an orbit dips, the thicker the air and the faster it falls; below about 120 km nothing can stay
        up. Reentry dates are rough estimates from altitude alone, since real drag also depends on each object&apos;s
        shape and mass and on the Sun.
      </p>

      <StaleNote iso={snapshot} topic="reentry" />

      {lowest ? (
        <>
          <div className="tile-grid mb-12 grid-cols-2 lg:grid-cols-4">
            {REENTRY_BANDS.slice(0, 2).map((b) => (
              <StatTile
                key={b.key}
                label={b.label}
                value={falling.filter((r) => r.status === b.key).length}
                hint={`${b.range} · ${b.outlook}`}
              />
            ))}
            <StatTile
              label="Lowest right now"
              value={`${Math.round(Number(lowest.perigee_km))} km`}
              hint={`${lowest.name}${lowestDown ? `, down ${lowestDown.label}` : ""}`}
              accent
            />
            <StatTile
              label="Starlink"
              value={falling.filter((r) => isStarlink(r.name)).length}
              hint={`of ${falling.length}; SpaceX steers retired ones down on purpose`}
            />
          </div>

          <div className="grid gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <div className="self-start lg:sticky lg:top-28">
              <div className="card p-5 sm:p-6">
                <ReentryLadder items={falling} snapshot={snapshot} />
              </div>
            </div>
            <div className="space-y-12">
              {groups.map(({ band, rows }) => (
                <section key={band.key}>
                  <SectionHeader title={`${band.label} · ${band.range}`} count={rows.length} />
                  <p className="-mt-2 mb-2 max-w-xl text-sm leading-relaxed text-ink-3">{BAND_NOTES[band.key]}</p>
                  <ul className="divide-y divide-line">
                    {rows.map((r) => (
                      <ReentryRow key={`${r.name}-${r.perigee_km}`} r={r} snapshot={snapshot} />
                    ))}
                  </ul>
                </section>
              ))}
              {items.length >= REENTRY_LIMIT && (
                <p className="text-xs leading-relaxed text-ink-4">
                  Only the {REENTRY_LIMIT} lowest objects are listed; more sit higher in the 300–400 km band.
                </p>
              )}
            </div>
          </div>
        </>
      ) : (
        <EmptyState message="No decaying objects in this snapshot." />
      )}
    </div>
  );
}
