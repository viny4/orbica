import Link from "next/link";
import { api } from "@/lib/api";
import { EmptyState, safe } from "@/components/EmptyState";
import { TimelineChart } from "@/components/timeline/TimelineChart";
import { OnThisDayCarousel } from "@/components/home/OnThisDayCarousel";
import { ERAS } from "@/components/timeline/eras";

export const runtime = "edge";

export const metadata = {
  title: "Timeline — Orbica",
  description: "Every orbital launch since Sputnik in 1957, decade by decade and year by year.",
};


export default async function TimelinePage() {
  const [years, onThisDay] = await Promise.all([safe(api.timelineYears(), []), safe(api.onThisDay(10), [])]);

  const thisYear = new Date().getUTCFullYear();
  // Flown launches only: the current year's rollup also counts scheduled ones.
  const flown = years
    .filter((y) => y.launch_year <= thisYear)
    .map((y) => (y.launch_year === thisYear ? { ...y, total_launches: y.successes + y.failures } : y));
  const total = flown.reduce((n, y) => n + y.total_launches, 0);
  const maxYear = Math.max(1, ...flown.map((y) => y.total_launches));

  const byDecade = new Map<number, typeof flown>();
  for (const y of flown) {
    const d = Math.floor(y.launch_year / 10) * 10;
    byDecade.set(d, [...(byDecade.get(d) ?? []), y]);
  }
  const decades = [...byDecade.keys()].sort((a, b) => b - a);

  // The carousel's card shape (patch + description come from the RPC).
  const days = onThisDay.map((l: any) => ({
    id: l.id,
    name: l.name,
    mission_name: l.mission_name ?? null,
    launch_time: l.launch_time,
    launch_year: l.launch_year,
    outcome: l.outcome,
    mission_patch_url: l.mission_patch_url ?? null,
    mission_description: l.mission_description ?? null,
    rocket_name: l.rocket_name ?? null,
    agency_name: l.agency_name ?? null,
  }));

  return (
    <div>
      {/* ── Hero: the whole story in one chart ─────────────────────────── */}
      <header>
        <p className="eyebrow">Since Sputnik · 4 October 1957</p>
        <h1 className="mt-4 max-w-4xl text-[clamp(2rem,1.2rem+3vw,3.75rem)] font-light leading-[1.05] tracking-tight">
          {total ? (
            <>
              <span className="text-accent">{total.toLocaleString("en-US")}</span> launches in {thisYear - 1957} years.
            </>
          ) : (
            "Every launch since Sputnik."
          )}
        </h1>
        <p className="mt-4 max-w-2xl text-lg font-light leading-relaxed text-ink-2">
          Each bar is one year. Hover to read it, click to open it — and follow the curve from the space race to today&apos;s record years.
        </p>
      </header>

      {years.length === 0 ? (
        <div className="mt-10">
          <EmptyState message="Timeline data is unavailable right now — please try again shortly." />
        </div>
      ) : (
        <>
          <div className="mt-10 border border-line bg-surface/40 p-4 sm:p-6">
            <TimelineChart years={years} />
          </div>

          {days.length > 0 && <OnThisDayCarousel items={days} className="mt-20" />}

          {/* ── Decade by decade ─────────────────────────────────────────── */}
          <section className="mt-20" aria-labelledby="decades-title">
            <p className="eyebrow">Decade by decade</p>
            <h2 id="decades-title" className="mt-3 text-3xl font-light tracking-tight sm:text-4xl">How we got here</h2>

            <div className="mt-10 divide-y divide-line border-y border-line">
              {decades.map((d) => {
                const ys = byDecade.get(d)!;
                const era = ERAS[d];
                const sum = ys.reduce((n, y) => n + y.total_launches, 0);
                const failed = ys.reduce((n, y) => n + y.failures, 0);
                const peak = ys.reduce((p, y) => (y.total_launches > p.total_launches ? y : p), ys[0]);
                const cells = Array.from({ length: 10 }, (_, i) => d + i).filter((yr) => yr >= 1957 && yr <= thisYear);
                const byYear = new Map(ys.map((y) => [y.launch_year, y]));
                return (
                  <section key={d} id={`d${d}`} className="grid scroll-mt-28 gap-6 py-10 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-12" aria-labelledby={`decade-${d}`}>
                    <div>
                      <h3 id={`decade-${d}`} className="flex items-baseline gap-4">
                        <span className="font-mono text-4xl font-light text-ink">{d}s</span>
                        {era && <span className="text-sm text-accent">{era.title}</span>}
                      </h3>
                      {era && <p className="mt-3 leading-relaxed text-ink-3">{era.story}</p>}
                      <p className="mt-4 font-mono text-[11px] uppercase tracking-[0.18em] text-ink-4">
                        {sum.toLocaleString("en-US")} launches · busiest {peak.launch_year}
                        {failed ? ` · ${failed} failed` : ""}
                      </p>
                    </div>

                    <ol className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
                      {cells.map((yr) => {
                        const y = byYear.get(yr);
                        if (!y) {
                          return (
                            <li key={yr} className="flex min-h-[92px] flex-col justify-end border border-line/50 p-2 opacity-40" aria-hidden>
                              <span className="font-mono text-[11px] text-ink-4">{yr}</span>
                            </li>
                          );
                        }
                        const f = y.total_launches / maxYear;
                        return (
                          <li key={yr}>
                            <Link
                              href={`/timeline/${yr}`}
                              className="group relative flex min-h-[92px] flex-col justify-between overflow-hidden border border-line p-2 transition-colors hover:border-accent/60"
                              aria-label={`${yr}: ${y.total_launches} launches${yr === thisYear ? " so far" : ""}`}
                            >
                              <span
                                aria-hidden
                                className="absolute inset-x-0 bottom-0 bg-accent-blue/25 transition-colors group-hover:bg-accent/30"
                                style={{ height: `${Math.max(4, f * 100)}%` }}
                              />
                              <span className="relative font-mono text-[11px] text-ink-3 group-hover:text-ink">{yr}</span>
                              <span className="relative text-lg font-light tabular-nums text-ink">{y.total_launches}</span>
                            </Link>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
