import Link from "next/link";
import type { Metadata } from "next";
import { rpcSafe } from "@/lib/db";
import { EmptyState } from "@/components/EmptyState";
import { Flag } from "@/components/Flag";
import { country } from "@/lib/flags";
import SitesMapLazy from "@/components/sites/SitesMapLazy";
import type { SiteDot } from "@/components/sites/SitesMap";

export const runtime = "edge";

export const metadata: Metadata = {
  title: "Launch sites — Orbica",
  description: "Every launch site on Earth on an interactive globe: how many rockets each has launched, what flies from it and what's scheduled next.",
  alternates: { canonical: "https://orbica.space/launch-sites" },
};

interface Site extends SiteDot {
  code: string | null;
  active: boolean | null;
  first_year: number | null;
  last_launch: string | null;
  operator_name: string | null;
  operator_slug: string | null;
}

// The world's launch sites: a globe to explore, then the busiest pads.
export default async function LaunchSitesPage() {
  const sites = await rpcSafe<Site[]>("api_launch_sites", {}, [], 1800);
  const used = sites.filter((s) => s.flown > 0);
  const total = used.reduce((n, s) => n + s.flown, 0);
  const nations = new Set(used.map((s) => s.country_code).filter(Boolean)).size;
  const active = used.filter((s) => s.last_launch && Date.now() - Date.parse(s.last_launch) < 365 * 86_400_000).length;

  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">Launch sites · since 1957</p>
      <h1 className="mt-3 max-w-4xl text-[clamp(2rem,1.2rem+3vw,3.75rem)] font-light leading-[1.05] tracking-tight">
        <span className="text-accent">{used.length}</span> places on Earth have launched rockets to orbit.
      </h1>
      <p className="mt-4 max-w-3xl text-lg font-light leading-relaxed text-ink-2">
        {total.toLocaleString("en-US")} launches from {nations} countries; {active} pads launched in the last 12 months. Drag the globe, hover a site to identify it, click to open its story.
      </p>

      {sites.length === 0 ? (
        <div className="mt-10">
          <EmptyState message="Launch sites are unavailable right now — please try again shortly." />
        </div>
      ) : (
        <>
          <div className="mt-10">
            <SitesMapLazy sites={sites.map(({ id, name, lat, lng, flown, upcoming, country_code }) => ({ id, name, lat, lng, flown, upcoming, country_code }))} />
          </div>

          <section className="mt-16">
            <h2 className="font-mono text-[10px] uppercase tracking-[0.26em] text-ink-3">Busiest pads</h2>
            <ol className="mt-4 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {used.map((s, i) => (
                <li key={s.id}>
                  <Link href={`/launch-sites/${s.id}`} className="group flex items-center gap-4 border border-line bg-surface/30 p-4 transition-colors hover:border-accent/50">
                    <span className="w-6 shrink-0 font-mono text-xs text-ink-4">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 truncate text-ink group-hover:text-accent">
                        {s.country_code && <Flag code={s.country_code} className="h-2.5 w-3.5 shrink-0 rounded-[1px]" />}
                        {s.name}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[10px] uppercase tracking-[0.12em] text-ink-4">
                        {[country(s.country_code)?.name, s.first_year ? `since ${s.first_year}` : null, s.upcoming ? `${s.upcoming} scheduled` : null].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="block text-xl font-light tabular-nums text-ink">{s.flown.toLocaleString("en-US")}</span>
                      <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-ink-4">launches</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}
