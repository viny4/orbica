export const runtime = "edge";
import Link from "next/link";
import type { Metadata } from "next";
import { api, type Rocket } from "@/lib/api";
import { EmptyState, safe } from "@/components/EmptyState";
import { SafeImg } from "@/components/SafeImg";

export const metadata: Metadata = {
  title: "Rockets — Orbica",
  description: "Every orbital launch vehicle since 1957 — active and retired rockets with specifications, launch records and 3D models.",
};

const FILTERS: { key: string; label: string; test: (r: Rocket) => boolean }[] = [
  { key: "all", label: "All", test: () => true },
  { key: "active", label: "Flying now", test: (r) => r.status === "active" },
  { key: "retired", label: "Retired", test: (r) => r.status === "retired" },
  { key: "reusable", label: "Reusable", test: (r) => r.reusable },
];

const n = (v: string | number | null | undefined) => (v == null ? 0 : Number(v) || 0);
const SORTS: { key: string; label: string; cmp: (a: Rocket, b: Rocket) => number }[] = [
  { key: "flown", label: "Most flown", cmp: (a, b) => b.total_launches - a.total_launches || a.name.localeCompare(b.name) },
  { key: "tallest", label: "Tallest", cmp: (a, b) => n(b.height_m) - n(a.height_m) },
  { key: "lift", label: "Heaviest lift", cmp: (a, b) => n(b.payload_leo_kg) - n(a.payload_leo_kg) },
  { key: "name", label: "A–Z", cmp: (a, b) => a.name.localeCompare(b.name) },
];

function NoPhoto() {
  return <div className="grid h-full w-full place-items-center bg-[radial-gradient(circle_at_50%_40%,rgb(124_196_255/0.1),transparent_70%)] font-mono text-[10px] uppercase tracking-[0.25em] text-ink-4">No photo</div>;
}

// The fleet: how many rockets there have been, today's workhorses to scale,
// then every vehicle as a photo card that reveals its numbers on hover.
export default async function RocketsPage({ searchParams }: { searchParams: { filter?: string; sort?: string } }) {
  const rockets = await safe(api.rockets(), []);
  const active = FILTERS.find((f) => f.key === searchParams.filter) ?? FILTERS[0];
  const sort = SORTS.find((s) => s.key === searchParams.sort) ?? SORTS[0];
  const shown = rockets.filter(active.test).sort(sort.cmp);
  const flying = rockets.filter((r) => r.status === "active");
  const flights = rockets.reduce((t, r) => t + (r.total_launches || 0), 0);
  // the most-flown rockets still in service, lined up by height, to scale
  const lineup = flying
    .filter((r) => n(r.height_m) > 0)
    .sort((a, b) => b.total_launches - a.total_launches)
    .slice(0, 10)
    .sort((a, b) => n(a.height_m) - n(b.height_m));
  const tallest = Math.max(1, ...lineup.map((r) => n(r.height_m)));
  const href = (filter: string, s: string) => {
    const q = new URLSearchParams();
    if (filter !== "all") q.set("filter", filter);
    if (s !== "flown") q.set("sort", s);
    const qs = q.toString();
    return qs ? `/rockets?${qs}` : "/rockets";
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">The fleet · since 1957</p>
          <h1 className="mt-3 max-w-4xl text-[clamp(2rem,1.2rem+3vw,3.75rem)] font-light leading-[1.05] tracking-tight">
            <span className="text-accent">{rockets.length.toLocaleString("en-US")}</span> rockets have flown {flights.toLocaleString("en-US")} launches.
          </h1>
          <p className="mt-4 max-w-2xl text-lg font-light leading-relaxed text-ink-2">{flying.length} of them are flying today. Hover a rocket for its numbers; open one for its whole story.</p>
        </div>
        <Link href="/compare" className="btn btn-secondary">
          Compare vehicles
        </Link>
      </div>

      {rockets.length === 0 ? (
        <div className="mt-10">
          <EmptyState message="The rocket catalogue is unavailable right now — please try again shortly." />
        </div>
      ) : (
        <>
          {lineup.length > 3 && (
            <section className="mt-12 border border-line bg-surface/30 p-5 sm:p-7" aria-labelledby="lineup-title">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="lineup-title" className="font-mono text-[10px] uppercase tracking-[0.24em] text-ink-3">
                  Today&apos;s workhorses, to scale
                </h2>
                <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-4">The {lineup.length} most-flown rockets in service</span>
              </div>
              <ol className="mt-6 flex h-72 items-end gap-2 sm:gap-4">
                {lineup.map((r) => {
                  const img = r.thumbnail_url || r.image_url;
                  return (
                    <li key={r.id} className="flex h-full min-w-0 flex-1 flex-col justify-end">
                      <Link href={`/rockets/${r.slug}`} className="group flex h-full flex-col justify-end" title={`${r.name}: ${n(r.height_m)} m, ${r.total_launches} flights`}>
                        <span className="mb-1 text-center font-mono text-[10px] tabular-nums text-ink-3 group-hover:text-accent">{n(r.height_m)} m</span>
                        <span className="relative block overflow-hidden border border-line bg-surface transition-colors group-hover:border-accent/70" style={{ height: `${(n(r.height_m) / tallest) * 82}%` }}>
                          {img ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={img} alt="" loading="lazy" className="h-full w-full object-cover opacity-80 transition-opacity group-hover:opacity-100" />
                          ) : (
                            <span className="block h-full w-full bg-accent/20" />
                          )}
                        </span>
                        <span className="mt-2 truncate text-center text-[11px] text-ink-2 group-hover:text-ink">{r.name}</span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          <div className="mt-12 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
            <nav aria-label="Filter rockets" className="flex flex-wrap gap-2">
              {FILTERS.map((f) => {
                const on = f.key === active.key;
                return (
                  <Link
                    key={f.key}
                    href={href(f.key, sort.key)}
                    aria-current={on ? "page" : undefined}
                    scroll={false}
                    className={`border px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.12em] transition-colors ${on ? "border-accent bg-accent text-void" : "border-line-strong text-ink-3 hover:text-ink"}`}
                  >
                    {f.label} <span className={on ? "text-void/60" : "text-ink-4"}>{rockets.filter(f.test).length}</span>
                  </Link>
                );
              })}
            </nav>
            <nav aria-label="Sort rockets" className="flex items-center gap-1 border border-line p-1">
              {SORTS.map((s) => (
                <Link
                  key={s.key}
                  href={href(active.key, s.key)}
                  scroll={false}
                  aria-current={s.key === sort.key ? "page" : undefined}
                  className={`px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors ${s.key === sort.key ? "bg-accent/15 text-accent" : "text-ink-3 hover:text-ink"}`}
                >
                  {s.label}
                </Link>
              ))}
            </nav>
          </div>

          <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((r) => {
              // Cards are ~400px wide: the thumbnail rendition when we have it
              // (the originals run to several MB).
              const img = r.thumbnail_url || r.image_url;
              const rate = r.total_launches ? Math.round((r.successful_launches / r.total_launches) * 100) : null;
              return (
                <li key={r.id}>
                  <Link href={`/rockets/${r.slug}`} className="group relative block overflow-hidden border border-line bg-surface transition-colors defer-render hover:border-accent/60">
                    <div className="relative aspect-[4/3] overflow-hidden">
                      {img ? (
                        <SafeImg src={img} alt={r.name} width={400} className="h-full w-full object-cover opacity-90 transition-[opacity,transform] duration-700 group-hover:scale-[1.05] group-hover:opacity-100" fallback={<NoPhoto />} />
                      ) : (
                        <NoPhoto />
                      )}
                      <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-void via-void/30 to-transparent" />
                      <div className="absolute left-3 top-3 flex gap-1.5 font-mono text-[9px] uppercase tracking-[0.16em]">
                        <span className={`border bg-void/80 px-1.5 py-0.5 backdrop-blur ${r.status === "active" ? "border-accent/60 text-accent" : "border-line-strong text-ink-3"}`}>{r.status === "active" ? "Flying" : r.status ?? "unknown"}</span>
                        {r.reusable && <span className="border border-line-strong bg-void/80 px-1.5 py-0.5 text-ink-2 backdrop-blur">Reusable</span>}
                      </div>
                      <div className="absolute inset-x-0 bottom-0 p-4">
                        <p className="text-xl font-light leading-tight text-ink">{r.name}</p>
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
                          {r.total_launches.toLocaleString("en-US")} flights{r.first_flight ? ` · since ${r.first_flight.slice(0, 4)}` : ""}
                        </p>
                      </div>
                      {/* hover: the numbers that matter */}
                      <dl className="absolute inset-x-0 bottom-0 grid translate-y-full grid-cols-3 gap-px bg-line transition-transform duration-300 ease-out group-hover:translate-y-0 group-focus-visible:translate-y-0 motion-reduce:transition-none">
                        {[
                          ["Height", n(r.height_m) ? `${n(r.height_m)} m` : "—"],
                          ["To low orbit", n(r.payload_leo_kg) ? `${(n(r.payload_leo_kg) / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} t` : "—"],
                          ["Success", rate != null ? `${rate}%` : "—"],
                        ].map(([k, v]) => (
                          <div key={k} className="bg-void/95 px-3 py-2.5 text-center backdrop-blur">
                            <dt className="font-mono text-[8px] uppercase tracking-[0.18em] text-ink-4">{k}</dt>
                            <dd className="mt-0.5 font-mono text-sm tabular-nums text-ink">{v}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
