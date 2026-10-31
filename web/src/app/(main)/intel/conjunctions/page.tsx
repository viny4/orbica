export const runtime = "edge";
import type { Metadata } from "next";
import { api } from "@/lib/api";
import { EmptyState, safe } from "@/components/EmptyState";
import { PageHeader, SectionHeader, StatTile } from "@/components/ui";
import { ApproachChart } from "@/components/intel/ApproachChart";
import { ConjunctionRow } from "@/components/intel/Rows";
import { StaleNote } from "@/components/intel/RelTime";
import {
  fmtMiss,
  fmtUtc,
  fmtUtcTime,
  HEAD_ON_KMS,
  isStarlink,
  MISS_BANDS,
  missBand,
  OVERTAKE_KMS,
  SCREEN,
  screenWindow,
  snapshotAt,
} from "@/lib/intel";

export const metadata: Metadata = {
  title: "Conjunction Watch: satellites passing close — Orbica",
  description:
    "The closest passes between tracked satellites and debris: how close each pair came, how fast they met, and how head-on their paths were.",
};

export default async function ConjunctionsPage() {
  const [items, weather, events] = await Promise.all([
    safe(api.intelConjunctions(), []),
    safe(api.intelSpaceWeather(), null),
    safe(api.intelEvents(), []),
  ]);
  const passes = [...items].sort((a, b) => Number(a.miss_km) - Number(b.miss_km));
  const snapshot = snapshotAt(weather, events);
  const span = screenWindow(passes);
  const groups = MISS_BANDS.map((band) => ({ band, rows: passes.filter((c) => missBand(Number(c.miss_km)) === band) })).filter(
    (g) => g.rows.length,
  );
  const closest = passes[0];
  const rel = passes.map((c) => Number(c.rel_speed_kms));

  return (
    <div>
      <PageHeader
        eyebrow="Space Intelligence · screened"
        title="Conjunction Watch"
        meta={
          span
            ? `${passes.length} close passes between ${fmtUtc(span.from)} and ${fmtUtcTime(span.to)} UTC`
            : "No close passes in this snapshot"
        }
        back={{ href: "/intel", label: "Intelligence" }}
      />
      <p className="-mt-6 mb-10 max-w-2xl text-sm font-light leading-relaxed text-ink-3">
        A conjunction is two objects passing close to each other. We move every tracked object {SCREEN.hours} hours
        forward in {SCREEN.stepSeconds}-second steps and keep the {SCREEN.keep} closest pairs that came within{" "}
        {SCREEN.thresholdKm} km, leaving out objects launched together and pairs flying in formation. Because positions
        are sampled, the true closest distance can be smaller than shown, and very fast crossings can slip between
        steps. It&apos;s a heads-up, not a collision forecast: operators judge the real risk with their own tracking.
      </p>

      <StaleNote iso={snapshot} topic="conjunctions" />

      {closest ? (
        <>
          <div className="tile-grid mb-12 grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Closest pass"
              value={fmtMiss(Number(closest.miss_km))}
              hint={`${closest.sat_a_name} ⇄ ${closest.sat_b_name}`}
              accent
            />
            <StatTile label="Under 1 km" value={passes.filter((c) => Number(c.miss_km) < 1).length} hint={`of ${passes.length} passes`} />
            <StatTile
              label="Near head-on"
              value={rel.filter((v) => v > HEAD_ON_KMS).length}
              hint={`faster than ${HEAD_ON_KMS} km/s; ${rel.filter((v) => v < OVERTAKE_KMS).length} were overtaking`}
            />
            <StatTile
              label="Starlink ⇄ Starlink"
              value={passes.filter((c) => isStarlink(c.sat_a_name) && isStarlink(c.sat_b_name)).length}
              hint={`of ${passes.length}: the busiest neighbourhood in orbit`}
            />
          </div>

          <div className="grid gap-10 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
            <div className="self-start lg:sticky lg:top-28">
              <div className="card p-5 sm:p-6">
                <ApproachChart items={passes} />
              </div>
            </div>
            <div className="space-y-12">
              {groups.map(({ band, rows }) => (
                <section key={band.label}>
                  <SectionHeader title={band.label} count={rows.length} />
                  <ul className="-mt-2 divide-y divide-line">
                    {rows.map((c, i) => (
                      <ConjunctionRow key={i} c={c} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        </>
      ) : (
        <EmptyState message="No close passes in this snapshot." />
      )}
    </div>
  );
}
