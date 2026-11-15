export const runtime = "edge";
import type { Metadata } from "next";
import { api } from "@/lib/api";
import { EmptyState, safe } from "@/components/EmptyState";
import { FailuresList } from "@/components/failures/FailuresList";
import { YearBars } from "@/components/entity/YearBars";

export const metadata: Metadata = {
  title: "Launch Failures — Orbica",
  description: "The historical record of orbital launch failures and partial failures since 1957 — every vehicle, mission and operator.",
};

// The failure archive as a story: how many launches failed, when, how the
// odds improved decade by decade, which rockets failed most, then every
// failure with what went wrong.
export default async function FailuresPage() {
  const [failures, years] = await Promise.all([safe(api.failures(1000, 0), null), safe(api.timelineYears(), [])]);
  const thisYear = new Date().getUTCFullYear();
  const byYear: Record<string, number> = {};
  const byRocket = new Map<string, number>();
  for (const f of failures ?? []) {
    const y = f.launch_year ?? (f.launch_time ? new Date(f.launch_time).getUTCFullYear() : null);
    if (y) byYear[y] = (byYear[y] ?? 0) + 1;
    if (f.rocket_name) byRocket.set(f.rocket_name, (byRocket.get(f.rocket_name) ?? 0) + 1);
  }
  const decades = new Map<number, { flown: number; failed: number }>();
  for (const y of years) {
    if (y.launch_year > thisYear) continue;
    const d = Math.floor(y.launch_year / 10) * 10;
    const e = decades.get(d) ?? { flown: 0, failed: 0 };
    e.flown += y.successes + y.failures;
    e.failed += y.failures;
    decades.set(d, e);
  }
  const rows = [...decades.entries()].filter(([, e]) => e.flown > 0).sort((a, b) => a[0] - b[0]).map(([d, e]) => ({ d, rate: (e.failed / e.flown) * 100, ...e }));
  const worst = rows.reduce<(typeof rows)[number] | null>((m, r) => (!m || r.rate > m.rate ? r : m), null);
  const latest = rows[rows.length - 1];
  const maxRate = Math.max(1, ...rows.map((r) => r.rate));
  const topRockets = [...byRocket.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const total = failures?.length ?? 0;

  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">Anomaly archive · since 1957</p>
      <h1 className="mt-3 max-w-4xl text-[clamp(2rem,1.2rem+3vw,3.75rem)] font-light leading-[1.05] tracking-tight">
        {total ? (
          <>
            <span className="text-accent">{total.toLocaleString("en-US")}</span> launches never made it.
          </>
        ) : (
          "Launch failures"
        )}
      </h1>
      {worst && latest && (
        <p className="mt-4 max-w-3xl text-lg font-light leading-relaxed text-ink-2">
          In the {worst.d}s, {worst.rate.toFixed(0)}% of launches failed. In the {latest.d}s it&apos;s {latest.rate.toFixed(1)}%. Every failure below, with what went wrong.
        </p>
      )}

      {failures === null ? (
        <div className="mt-10">
          <EmptyState message="The failure archive is unavailable right now — please try again shortly." />
        </div>
      ) : (
        <>
          <div className="mt-10 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <div className="border border-line bg-surface/30 p-5">
              <YearBars years={byYear} label="Failures" />
            </div>
            <div className="border border-line bg-surface/30 p-5">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-4">Share of launches that failed, by decade</p>
              <ul className="mt-4 space-y-2">
                {rows.map((r) => (
                  <li key={r.d} className="grid grid-cols-[3.5rem_minmax(0,1fr)_3.5rem] items-center gap-3 text-sm">
                    <span className="font-mono text-xs text-ink-3">{r.d}s</span>
                    <span className="h-2 bg-line">
                      <span className="block h-full bg-danger/70" style={{ width: `${(r.rate / maxRate) * 100}%` }} />
                    </span>
                    <span className="text-right font-mono text-xs tabular-nums text-ink-2">{r.rate.toFixed(1)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {topRockets.length > 0 && (
            <section className="mt-12">
              <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">Most failures</p>
              <h2 className="mt-2 text-3xl font-light tracking-tight">The rockets that failed most often</h2>
              <ul className="mt-6 grid gap-2 md:grid-cols-2">
                {topRockets.map(([name, n]) => (
                  <li key={name} className="border border-line bg-surface/30 p-4">
                    <span className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate text-ink">{name}</span>
                      <span className="font-mono tabular-nums text-ink-2">{n}</span>
                    </span>
                    <span className="mt-2 block h-1 bg-line">
                      <span className="block h-full bg-danger/70" style={{ width: `${(n / topRockets[0][1]) * 100}%` }} />
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-ink-4">Long-serving rockets fly more often, so they also appear here more; see each rocket&apos;s page for its success rate.</p>
            </section>
          )}

          <section className="mt-14">
            <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">The record</p>
            <h2 className="mb-6 mt-2 text-3xl font-light tracking-tight">Every failure, and what went wrong</h2>
            <FailuresList failures={failures} />
          </section>
        </>
      )}
    </div>
  );
}
