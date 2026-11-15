export const runtime = "edge";
import Link from "next/link";
import type { Metadata } from "next";
import { rpcSafe } from "@/lib/db";
import { EmptyState } from "@/components/EmptyState";
import { Flag } from "@/components/Flag";

export const metadata: Metadata = {
  title: "Constellations — Orbica",
  description: "Satellite constellations — Starlink, OneWeb, GPS, Galileo and more: how many satellites each has in orbit, who runs it, and where it flies.",
  alternates: { canonical: "https://orbica.space/constellations" },
};

interface Fleet {
  name: string;
  n: number;
  in_orbit: number;
  operator: string | null;
  owner: string | null;
  orbit: string | null;
  alt_km: number | null;
  first_launch: string | null;
  last_launch: string | null;
  image_url: string | null;
}

// Fleets of satellites working together: how big each is, who runs it and
// where it flies, as image-led cards sized by what's in orbit now.
export default async function ConstellationsPage() {
  const fleets = await rpcSafe<Fleet[]>("api_constellations_overview", {}, [], 1800);
  const inOrbit = fleets.reduce((t, f) => t + f.in_orbit, 0);
  const biggest = fleets[0];
  const max = Math.max(1, ...fleets.map((f) => f.in_orbit));

  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">Constellations</p>
      <h1 className="rise mt-3 max-w-4xl text-[clamp(2rem,1.2rem+3vw,3.75rem)] font-light leading-[1.05] tracking-tight">
        <span className="text-accent">{inOrbit.toLocaleString("en-US")}</span> satellites fly in {fleets.length} fleets.
      </h1>
      {biggest && (
        <p className="mt-4 max-w-3xl text-lg font-light leading-relaxed text-ink-2">
          {biggest.name} alone has {biggest.in_orbit.toLocaleString("en-US")} in orbit, {Math.round((biggest.in_orbit / Math.max(1, inOrbit)) * 100)}% of every constellation satellite. Open one to see its shells, its launches year by year and every member.
        </p>
      )}

      {fleets.length === 0 ? (
        <div className="mt-10">
          <EmptyState message="Constellations are unavailable right now — please try again shortly." />
        </div>
      ) : (
        <ul className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {fleets.map((f) => (
            <li key={f.name}>
              <Link href={`/constellations/${encodeURIComponent(f.name.toLowerCase())}`} className="group block overflow-hidden border border-line bg-surface/40 transition-colors hover:border-accent/60">
                <div className="relative aspect-[16/9] overflow-hidden bg-surface">
                  {f.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={f.image_url} alt="" loading="lazy" className="h-full w-full object-cover opacity-80 transition-[opacity,transform] duration-700 group-hover:scale-[1.05] group-hover:opacity-100" />
                  ) : (
                    <div className="h-full w-full bg-[radial-gradient(circle_at_30%_30%,rgb(124_196_255/0.14),transparent_65%)]" />
                  )}
                  <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-void via-void/30 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 p-4">
                    <p className="text-2xl font-light text-ink">{f.name}</p>
                    <p className="mt-0.5 flex items-center gap-2 truncate font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
                      {f.owner && <Flag code={f.owner} className="h-2.5 w-3.5 shrink-0 rounded-[1px]" />}
                      {[f.operator, f.orbit].filter(Boolean).join(" · ") || "Constellation"}
                    </p>
                  </div>
                </div>
                <div className="p-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-3xl font-light tabular-nums text-ink">{f.in_orbit.toLocaleString("en-US")}</span>
                    <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-4">
                      in orbit{f.n > f.in_orbit ? ` · ${(f.n - f.in_orbit).toLocaleString("en-US")} re-entered` : ""}
                    </span>
                  </div>
                  <span className="mt-2 block h-1 bg-line">
                    <span className="block h-full bg-accent/70 transition-colors group-hover:bg-accent" style={{ width: `${Math.max(1, (f.in_orbit / max) * 100)}%` }} />
                  </span>
                  <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-4">
                    {[f.alt_km ? `~${f.alt_km.toLocaleString("en-US")} km up` : null, f.first_launch ? `since ${f.first_launch.slice(0, 4)}` : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
