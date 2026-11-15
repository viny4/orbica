export const runtime = "edge";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { rpcSafe } from "@/lib/db";
import { resolveImage } from "@/lib/images";
import { JsonLd, breadcrumbSchema } from "@/components/JsonLd";
import { EntityHero, Section, StatStrip } from "@/components/entity/EntityParts";
import { YearBars } from "@/components/entity/YearBars";

interface Profile {
  name: string;
  stats: { total: number; in_orbit: number; reentered: number; first: string | null; last: string | null; alt_km: number | null; shells: { deg: number; n: number }[] | null };
  operators: { name: string; n: number }[] | null;
  years: Record<string, number> | null;
  image: { image_url: string | null; wikipedia_url: string | null; name: string } | null;
  description: string | null;
  members: { slug: string; name: string; norad_id: number | null; launch_date: string | null; reentry_date: string | null; alt_km: number | null; inclination_deg: number | null }[] | null;
}

const load = (name: string) => rpcSafe<Profile | null>("api_constellation_profile", { p1: decodeURIComponent(name) }, null, 1800);

export async function generateMetadata({ params }: { params: { name: string } }): Promise<Metadata> {
  const p = await load(params.name);
  if (!p) notFound();
  return {
    title: `${p.name} constellation — Orbica`,
    description: `${p.name}: ${p.stats.in_orbit.toLocaleString("en-US")} satellites in orbit, launches by year, orbital shells and every member.`,
    alternates: { canonical: `https://orbica.space/constellations/${encodeURIComponent(p.name.toLowerCase())}` },
  };
}

// One constellation as a story: how big it is, who runs it, how it grew year
// by year, the orbital shells it fills, and its members.
export default async function ConstellationPage({ params }: { params: { name: string } }) {
  const p = await load(params.name);
  if (!p) notFound();
  const { stats: s } = p;
  const image = p.image ? await resolveImage({ stored: p.image.image_url, wikipedia: p.image.wikipedia_url }) : null;
  const operator = p.operators?.[0]?.name;
  const peak = p.years ? Object.entries(p.years).reduce((b, e) => (e[1] > b[1] ? e : b), ["", 0] as [string, number]) : null;
  const sentence = `${p.name} has ${s.in_orbit.toLocaleString("en-US")} satellite${s.in_orbit === 1 ? "" : "s"} in orbit${operator ? `, run by ${operator}` : ""}${s.alt_km ? `, flying about ${s.alt_km.toLocaleString("en-US")} km up` : ""}.${s.first ? ` The first launched in ${s.first.slice(0, 4)}` : ""}${peak && peak[1] ? `; the busiest year was ${peak[0]} with ${peak[1]} launched` : ""}.${s.reentered ? ` ${s.reentered.toLocaleString("en-US")} have already come back down.` : ""}`;
  const shells = p.stats.shells ?? [];
  const maxShell = Math.max(1, ...shells.map((x) => x.n));

  return (
    <div>
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          { name: "Constellations", path: "/constellations" },
          { name: p.name, path: `/constellations/${encodeURIComponent(p.name.toLowerCase())}` },
        ])}
      />
      <EntityHero
        back={{ href: "/constellations", label: "Constellations" }}
        image={image}
        imageAlt={p.image?.name ?? p.name}
        eyebrow={["Constellation", operator].filter(Boolean).join(" · ")}
        title={p.name}
        sentence={sentence}
        actions={
          <>
            <Link href="/track" className="btn btn-primary">
              ◉ See them live
            </Link>
            <Link href={`/satellites?q=${encodeURIComponent(p.name)}`} className="btn btn-secondary">
              Browse all {s.total.toLocaleString("en-US")}
            </Link>
          </>
        }
      />
      <StatStrip
        stats={[
          { label: "In orbit", value: s.in_orbit.toLocaleString("en-US"), accent: true },
          { label: "Launched", value: s.total.toLocaleString("en-US") },
          { label: "Re-entered", value: s.reentered ? s.reentered.toLocaleString("en-US") : null },
          { label: "Typical altitude", value: s.alt_km ? s.alt_km.toLocaleString("en-US") : null, unit: "km" },
          { label: "First launch", value: s.first?.slice(0, 4) ?? null },
          { label: "Latest", value: s.last?.slice(0, 10) ?? null },
        ]}
      />
      {p.description && (
        <Section kicker="What it is" title="The mission">
          <p className="max-w-3xl text-lg font-light leading-relaxed text-ink-2">{p.description}</p>
        </Section>
      )}
      {p.years && (
        <Section kicker="How it grew" title="Satellites launched each year">
          <div className="border border-line bg-surface/30 p-5">
            <YearBars years={p.years} label="Satellites launched" />
          </div>
        </Section>
      )}
      {shells.length > 0 && (
        <Section kicker="Orbital shells" title="Where they fly, by inclination">
          <ul className="grid gap-2 md:grid-cols-2">
            {shells.map((x) => (
              <li key={x.deg} className="border border-line bg-surface/30 p-4">
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="text-ink">{x.deg}° inclination</span>
                  <span className="font-mono tabular-nums text-ink-2">{x.n.toLocaleString("en-US")}</span>
                </span>
                <span className="mt-2 block h-1 bg-line">
                  <span className="block h-full bg-accent/70" style={{ width: `${(x.n / maxShell) * 100}%` }} />
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-4">Inclination is the tilt of the orbit against the equator: it sets the highest latitude a satellite flies over.</p>
        </Section>
      )}
      {p.members && p.members.length > 0 && (
        <Section kicker="Members" title={`Newest ${Math.min(p.members.length, 120)} of ${s.total.toLocaleString("en-US")}`}>
          <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
            {p.members.map((m) => (
              <li key={m.slug} className="border-b border-line">
                <Link href={`/satellites/${m.slug}`} className="group flex items-baseline justify-between gap-3 py-2 text-sm">
                  <span className={`truncate group-hover:text-accent ${m.reentry_date ? "text-ink-4 line-through" : "text-ink-2"}`}>{m.name}</span>
                  <span className="shrink-0 font-mono text-[10px] text-ink-4">{m.launch_date ?? ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
