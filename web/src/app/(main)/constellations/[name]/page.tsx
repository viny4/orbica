export const runtime = "edge";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { rpcSafe } from "@/lib/db";
import { resolveImage } from "@/lib/images";
import { JsonLd, breadcrumbSchema } from "@/components/JsonLd";
import { EntityHero, Section, StatStrip } from "@/components/entity/EntityParts";
import { YearBars } from "@/components/entity/YearBars";
import { guideFor, reach } from "@/lib/constellationGuide";

interface Profile {
  name: string;
  stats: { total: number; in_orbit: number; working: number; not_working: number; reentered: number; first: string | null; last: string | null; alt_km: number | null; period_min: number | null; shells: { deg: number; n: number }[] | null };
  altitudes: { km: number; n: number }[] | null;
  recent: { launched_30d: number; reentered_30d: number; launched_365d: number; reentered_365d: number } | null;
  updated_at: string | null;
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
  const guide = guideFor(p.name);
  const operator = guide?.operator ?? p.operators?.[0]?.name;
  const fmt = (n: number) => n.toLocaleString("en-US");
  const peak = p.years ? Object.entries(p.years).reduce((b, e) => (e[1] > b[1] ? e : b), ["", 0] as [string, number]) : null;
  const sentence = `${p.name} has ${fmt(s.working || s.in_orbit)} ${s.working ? "working " : ""}satellite${(s.working || s.in_orbit) === 1 ? "" : "s"} in orbit${operator ? `, run by ${operator}` : ""}${s.alt_km ? `, most about ${fmt(s.alt_km)} km up` : ""}${s.period_min ? `, each circling the Earth every ${Math.round(s.period_min)} minutes` : ""}.${s.first ? ` The first launched in ${s.first.slice(0, 4)}` : ""}${peak && peak[1] ? `; the busiest year was ${peak[0]} with ${fmt(peak[1])} launched` : ""}.`;
  const alts = (p.altitudes ?? []).filter((a) => a.n > 0);
  const maxAlt = Math.max(1, ...alts.map((a) => a.n));
  const leo = (s.alt_km ?? 0) > 0 && (s.alt_km ?? 0) < 2000;
  const climbing = leo ? alts.filter((a) => a.km < 400 && (s.alt_km ?? 0) >= 450).reduce((t, a) => t + a.n, 0) : 0;
  const r = p.recent;
  const net30 = r ? r.launched_30d - r.reentered_30d : 0;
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
          { label: "Working", value: s.working ? fmt(s.working) : null, accent: true },
          { label: "In orbit", value: fmt(s.in_orbit) },
          { label: "Ever launched", value: fmt(s.total) },
          { label: "Re-entered", value: s.reentered ? fmt(s.reentered) : null },
          { label: "Median altitude", value: s.alt_km ? fmt(s.alt_km) : null, unit: "km" },
          { label: "One orbit", value: s.period_min ? `${Math.round(s.period_min)}` : null, unit: "min" },
        ]}
      />

      {/* ── 1. Overview: what it is, and the three questions everyone asks ── */}
      {guide ? (
        <Section kicker="Overview" title={`What is ${p.name}?`}>
          <p className="max-w-3xl text-lg font-light leading-relaxed text-ink-2">{guide.what}</p>
          {guide.confidence === "partly-undisclosed" && (
            <p className="mt-3 max-w-3xl border-l-2 border-accent/60 pl-3 text-sm text-ink-3">Its operator does not publish full details. What follows separates tracked facts (orbits, counts, dates) from reported assessments.</p>
          )}
          <div className="mt-6 grid gap-3 lg:grid-cols-3">
            {[
              ["Why so many satellites?", guide.why],
              ["How does it work?", guide.how],
              ...(guide.end ? [["What happens when one stops working?", guide.end]] : []),
            ].map(([q, a], i) => (
              <details key={q} open={i === 0} className="group border border-line bg-surface/30 p-4 open:border-accent/40">
                <summary className="cursor-pointer list-none text-ink marker:hidden">
                  <span className="flex items-center justify-between gap-3">
                    {q}
                    <span aria-hidden className="font-mono text-accent transition-transform group-open:rotate-45">+</span>
                  </span>
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-ink-2">{a}</p>
              </details>
            ))}
          </div>
        </Section>
      ) : (
        p.description && (
          <Section kicker="Overview" title="What it is">
            <p className="max-w-3xl text-lg font-light leading-relaxed text-ink-2">{p.description}</p>
          </Section>
        )
      )}

      {/* ── 2. Live ── */}
      <Section kicker="Live" title="See them move right now">
        <div className="flex flex-wrap items-center justify-between gap-4 border border-line bg-surface/30 p-5">
          <p className="max-w-2xl text-sm leading-relaxed text-ink-2">
            The tracker computes every satellite&apos;s current position in your browser from its latest published orbit. Colour by constellation to pick out {p.name}, or open <Link href="/sky" className="text-accent hover:underline">Your sky</Link> to see which {p.name} satellites pass over you tonight.
          </p>
          <Link href="/track" className="btn btn-primary">◉ Open the live tracker</Link>
        </div>
      </Section>

      {/* ── 3. Orbital configuration ── */}
      {alts.length > 1 && (
        <Section kicker="Orbital configuration" title="How high they fly">
          <p className="mb-4 max-w-3xl text-sm leading-relaxed text-ink-3">
            Each bar counts the satellites now orbiting within that 50 km band (average of their highest and lowest point).
            {climbing > 0 && ` The ${fmt(climbing)} below 400 km are mostly freshly launched satellites still raising their orbits with their own thrusters, or old ones sinking before re-entry.`}
          </p>
          <ul className="space-y-1.5" aria-label="Satellites by altitude">
            {alts.map((a) => (
              <li key={a.km} className="grid grid-cols-[6.5rem_1fr_4rem] items-center gap-3 font-mono text-[11px] tabular-nums">
                <span className="text-ink-3">{fmt(a.km)}–{fmt(a.km + 50)} km</span>
                <span className="block h-2.5 bg-line">
                  <span className="block h-full bg-accent/75" style={{ width: `${Math.max(0.6, (a.n / maxAlt) * 100)}%` }} />
                </span>
                <span className="text-right text-ink-2">{fmt(a.n)}</span>
              </li>
            ))}
          </ul>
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
        <Section kicker="Coverage" title="Which parts of the Earth they reach">
          <ul className="grid gap-2 md:grid-cols-2">
            {shells.map((x) => (
              <li key={x.deg} className="border border-line bg-surface/30 p-4">
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="text-ink">Tilted {x.deg}°</span>
                  <span className="font-mono tabular-nums text-ink-2">{x.n.toLocaleString("en-US")} satellites</span>
                </span>
                <span className="mt-1 block text-xs text-ink-3">
                  {x.deg > 80 && x.deg < 100 ? "Passes over both poles: covers the whole Earth" : `Flies as far as ${reach(x.deg).lat}° north and south, about the latitude of ${reach(x.deg).near}`}
                </span>
                <span className="mt-2 block h-1 bg-line">
                  <span className="block h-full bg-accent/70" style={{ width: `${(x.n / maxShell) * 100}%` }} />
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 max-w-3xl text-xs leading-relaxed text-ink-4">The tilt (inclination) of an orbit against the equator sets the highest latitude a satellite flies over. Operators mix tilts: lower ones concentrate satellites over the latitudes where most people live, steeper and polar ones reach the far north and south. Each satellite&apos;s signal also reaches a few hundred kilometres beyond the ground track below it.</p>
        </Section>
      )}

      {/* ── 4. Recent changes ── */}
      {r && (r.launched_365d > 0 || r.reentered_365d > 0) && (
        <Section kicker="Recent changes" title={net30 >= 0 ? "Still growing" : "Shrinking"}>
          <dl className="grid gap-px border border-line bg-line sm:grid-cols-4">
            {[
              ["Launched, last 30 days", r.launched_30d],
              ["Re-entered, last 30 days", r.reentered_30d],
              ["Launched, last 12 months", r.launched_365d],
              ["Re-entered, last 12 months", r.reentered_365d],
            ].map(([k, v]) => (
              <div key={k as string} className="bg-void p-4">
                <dt className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-4">{k}</dt>
                <dd className="mt-1 font-mono text-2xl font-light tabular-nums text-ink">{fmt(v as number)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-ink-4">
            Net change over 30 days: {net30 >= 0 ? "+" : ""}
            {fmt(net30)}. Counts follow the public catalogue, which lists new satellites a few days to weeks after launch.
          </p>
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

      {/* ── Sources ── */}
      <p className="mt-14 border-t border-line pt-4 font-mono text-[10px] uppercase leading-relaxed tracking-[0.14em] text-ink-4">
        Data: CelesTrak satellite catalogue (orbits, operational status, re-entries) and Space-Track; launch dates from Launch Library 2
        {p.updated_at ? ` · last updated ${new Date(p.updated_at).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}. Explanations: operators&apos; published designs.
      </p>
    </div>
  );
}
