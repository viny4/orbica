export const runtime = "edge";
import Link from "next/link";
import type { Metadata } from "next";
import { api, getLaunchTitle } from "@/lib/api";
import { safe } from "@/components/EmptyState";
import { OnThisDayCarousel } from "@/components/home/OnThisDayCarousel";

export const metadata: Metadata = {
  title: "On this day in spaceflight — Orbica",
  description: "Every orbital launch that happened on today's date in earlier years, from the space race to last year.",
};

// Today's date through spaceflight history: the highlights one at a time,
// then every launch on this date, decade by decade.
export default async function OnThisDayPage() {
  const rows = (await safe(api.onThisDay(50), [])) as any[];
  const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  const items = rows.map((l) => ({
    id: l.id,
    name: l.name,
    mission_name: l.mission_name ?? null,
    launch_time: l.launch_time,
    launch_year: l.launch_year ?? new Date(l.launch_time).getUTCFullYear(),
    outcome: l.outcome,
    mission_patch_url: l.mission_patch_url ?? null,
    mission_description: l.mission_description ?? null,
    rocket_name: l.rocket_name ?? null,
    agency_name: l.agency_name ?? null,
  }));
  const highlights = [...items].sort((a, b) => Number(!!b.mission_description) - Number(!!a.mission_description) || a.launch_year - b.launch_year).slice(0, 8);
  const byDecade = new Map<number, typeof items>();
  for (const l of items) {
    const d = Math.floor(l.launch_year / 10) * 10;
    byDecade.set(d, [...(byDecade.get(d) ?? []), l]);
  }
  const decades = [...byDecade.keys()].sort((a, b) => a - b);
  const first = items.reduce<number | null>((m, l) => (m == null || l.launch_year < m ? l.launch_year : m), null);

  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">On this day · {today}</p>
      <h1 className="rise mt-3 max-w-4xl text-[clamp(2rem,1.2rem+3vw,3.75rem)] font-light leading-[1.05] tracking-tight">
        {items.length ? (
          <>
            <span className="text-accent">{items.length}</span> rockets lifted off on {today}
            {first ? ` since ${first}` : ""}.
          </>
        ) : (
          `No launches on ${today} in earlier years.`
        )}
      </h1>
      {items.length > 0 && <OnThisDayCarousel items={highlights} className="mt-10" />}
      <div className="mt-16 space-y-10">
        {decades.map((d) => (
          <section key={d} className="grid gap-4 border-t border-line pt-6 md:grid-cols-[10rem_minmax(0,1fr)]">
            <h2 className="font-mono text-3xl font-light text-ink">{d}s</h2>
            <ul className="grid gap-2 sm:grid-cols-2">
              {byDecade.get(d)!.map((l) => {
                const fail = l.outcome === "failure" || l.outcome === "partial_failure";
                return (
                  <li key={l.id}>
                    <Link href={`/launches/${l.id}`} className="group flex items-center gap-3 border border-line bg-surface/30 p-3 transition-colors hover:border-accent/50">
                      <span className="grid h-11 w-11 shrink-0 place-items-center border border-line bg-surface">
                        {l.mission_patch_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={l.mission_patch_url} alt="" loading="lazy" className="h-full w-full object-contain p-1" />
                        ) : (
                          <span className="font-mono text-[10px] text-ink-3">{l.launch_year}</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-ink group-hover:text-accent">{getLaunchTitle(l.mission_name, l.name, l.rocket_name)}</span>
                        <span className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-4">
                          <span className={`h-1.5 w-1.5 rounded-full ${fail ? "bg-danger" : "bg-success"}`} aria-hidden />
                          {l.launch_year} · {[l.rocket_name, l.agency_name].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
