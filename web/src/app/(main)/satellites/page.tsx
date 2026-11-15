export const runtime = "edge";
import Link from "next/link";
import type { Metadata } from "next";
import { api, type Satellite } from "@/lib/api";
import { rpcSafe } from "@/lib/db";
import { safe } from "@/components/EmptyState";
import SatelliteBrowser from "@/components/satellites/SatelliteBrowser";
import { filterQuery, type Sat, type SatFilters } from "@/components/satellites/satFilters";
import { CardGrid } from "@/components/entity/EntityParts";

export const metadata: Metadata = {
  title: "Satellites — Orbica",
  description: "Browse 26,000+ catalogued satellites, rocket bodies and debris — filter by purpose, orbit and status, and open any object's live orbit.",
};

interface Overview {
  tracked: number;
  by_orbit: { orbit_type: string; n: number }[];
  constellations: { name: string; n: number }[];
  featured: { slug: string; name: string; image_url: string; purpose: string | null; norad_id: number | null }[];
  newest: { slug: string; name: string; purpose: string | null; launch_date: string; image_url: string | null }[];
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

// What's up there: the count in orbit right now, notable spacecraft with
// photos, the biggest constellations, the orbits, the newest arrivals, then
// the full filterable catalogue.
export default async function SatellitesPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const type = one(searchParams.type);
  const filters: SatFilters = {
    purpose: one(searchParams.purpose),
    orbit: one(searchParams.orbit),
    status: one(searchParams.status),
    // Payloads by default; ?type=all shows rocket bodies + debris too.
    type: type === "all" ? "" : type || "PAY",
    q: one(searchParams.q).slice(0, 100),
  };
  const filtered = Boolean(filters.purpose || filters.orbit || filters.status || filters.q || type);
  const [initial, ov] = await Promise.all([safe(api.satelliteList(filterQuery(filters)), null), filtered ? Promise.resolve(null) : rpcSafe<Overview | null>("api_satellites_overview", {}, null, 1800)]);
  const maxC = Math.max(1, ...(ov?.constellations ?? []).map((c) => c.n));

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">The live sky</p>
          <h1 className="mt-3 max-w-4xl text-[clamp(2rem,1.2rem+3vw,3.75rem)] font-light leading-[1.05] tracking-tight">
            {ov?.tracked ? (
              <>
                <span className="text-accent">{ov.tracked.toLocaleString("en-US")}</span> objects are orbiting Earth right now.
              </>
            ) : (
              "Satellites"
            )}
          </h1>
          <p className="mt-4 max-w-2xl text-lg font-light leading-relaxed text-ink-2">From the International Space Station to swarms of internet satellites. Open any one for its live orbit and when it passes over you.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/track" className="btn btn-primary">
            ◉ Live tracker
          </Link>
          <Link href="/sky" className="btn btn-secondary">
            What&apos;s over me?
          </Link>
        </div>
      </div>

      {ov && (
        <>
          {ov.featured.length > 0 && (
            <section className="mt-14">
              <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">Notable spacecraft</p>
              <h2 className="mb-6 mt-2 text-3xl font-light tracking-tight">The biggest things up there</h2>
              <CardGrid items={ov.featured.map((s) => ({ href: `/satellites/${s.slug}`, title: s.name, caption: [s.purpose, s.norad_id ? `NORAD ${s.norad_id}` : null].filter(Boolean).join(" · "), image: s.image_url }))} />
            </section>
          )}

          <div className="mt-14 grid gap-10 lg:grid-cols-2">
            {ov.constellations.length > 0 && (
              <section>
                <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">Constellations</p>
                <h2 className="mb-5 mt-2 text-2xl font-light tracking-tight">Fleets working together</h2>
                <ul className="space-y-2">
                  {ov.constellations.map((c) => (
                    <li key={c.name}>
                      <Link href={`/constellations/${encodeURIComponent(c.name.toLowerCase())}`} className="group block">
                        <span className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="text-ink-2 group-hover:text-accent">{c.name}</span>
                          <span className="font-mono tabular-nums text-ink-3">{c.n.toLocaleString("en-US")}</span>
                        </span>
                        <span className="mt-1 block h-1.5 bg-line">
                          <span className="block h-full bg-accent/70 transition-colors group-hover:bg-accent" style={{ width: `${(c.n / maxC) * 100}%` }} />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section>
              <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">Where they fly</p>
              <h2 className="mb-5 mt-2 text-2xl font-light tracking-tight">Orbits</h2>
              <div className="flex flex-wrap gap-2">
                {ov.by_orbit.map((o) => (
                  <Link key={o.orbit_type} href={`/satellites?orbit=${encodeURIComponent(o.orbit_type)}`} className="border border-line px-3 py-2 transition-colors hover:border-accent/60">
                    <span className="block font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">{o.orbit_type}</span>
                    <span className="text-xl font-light tabular-nums text-ink">{o.n.toLocaleString("en-US")}</span>
                  </Link>
                ))}
              </div>
              {ov.newest.length > 0 && (
                <>
                  <h3 className="mb-3 mt-8 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3">Newest arrivals</h3>
                  <ul className="divide-y divide-line border-y border-line">
                    {ov.newest.map((s) => (
                      <li key={s.slug}>
                        <Link href={`/satellites/${s.slug}`} className="group flex items-baseline justify-between gap-3 py-2 text-sm">
                          <span className="truncate text-ink-2 group-hover:text-accent">{s.name}</span>
                          <span className="shrink-0 font-mono text-[10px] text-ink-4">{s.launch_date}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>
        </>
      )}

      <section className="mt-16">
        <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">The catalogue</p>
        <h2 className="mb-6 mt-2 text-3xl font-light tracking-tight">Browse and filter every object</h2>
        <SatelliteBrowser key={filterQuery(filters)} initialFilters={filters} initialItems={initial as (Sat & Satellite)[] | null} />
      </section>
    </div>
  );
}
