import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { api } from "@/lib/api";
import { rpcSafe } from "@/lib/db";
import { resolveImage } from "@/lib/images";
import { JsonLd, breadcrumbSchema } from "@/components/JsonLd";
import { Flag } from "@/components/Flag";
import { country } from "@/lib/flags";
import { CardGrid, EntityHero, LaunchList, Section, StatStrip, type LaunchItem } from "@/components/entity/EntityParts";
import { YearBars } from "@/components/entity/YearBars";

export const runtime = "edge";

interface Profile {
  agency: { id: string; slug: string; name: string; abbrev: string | null; country_code: string | null; agency_type: string | null; founding_year: number | null; description: string | null; logo_url: string | null; website: string | null };
  stats: { flown: number; successes: number; failures: number; upcoming: number; first: string | null; last: string | null; last12m: number };
  years: Record<string, number> | null;
  hero: { id: string; name: string; launch_time: string; image_url: string } | null;
  rockets: { slug: string; name: string; image_url: string | null; n: number; last: string }[];
  built: { slug: string; name: string; image_url: string | null; total_launches: number | null }[];
  sites: { id: string; name: string; country_code: string | null; n: number }[];
  recent: LaunchItem[];
  upcoming: LaunchItem[];
  satellites: { slug: string; name: string; purpose: string | null; image_url: string | null; launch_date: string | null }[];
  satellite_count: number;
}

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const a = await api.agency(params.id).catch(() => undefined);
  if (a === null) notFound();
  if (!a) return { title: "Agency — Orbica" };
  return {
    title: `${a.name} — Orbica`,
    description: `${a.name} is a ${a.agency_type?.toLowerCase() ?? "space agency"} based in ${country(a.country_code)?.name ?? "Unknown"}. View their launch history and vehicles on Orbica.`,
    alternates: { canonical: `https://orbica.space/agencies/${a.slug || params.id}` },
  };
}

const year = (iso: string | null | undefined) => (iso ? new Date(iso).getUTCFullYear() : null);

// An agency as a story: its latest launch photo, who it is in one sentence,
// its record and every year it flew, the rockets it flies and builds, where
// it launches from, the satellites it operates and its next launches.
export default async function AgencyDetailPage({ params }: { params: { id: string } }) {
  const p = await rpcSafe<Profile | null>("api_agency_profile", { p1: params.id }, null, 900);
  if (!p) {
    // fall back to the basic record so a database hiccup isn't a 404
    const a = await api.agency(params.id).catch(() => null);
    if (!a) notFound();
    return (
      <div>
        <p className="eyebrow">Agency</p>
        <h1 className="mt-3 text-title font-light">{String(a.name)}</h1>
        {a.description && <p className="mt-4 max-w-3xl text-ink-2">{String(a.description)}</p>}
      </div>
    );
  }
  const { agency: a, stats: s } = p;
  const nation = country(a.country_code);
  const image = p.hero ? await resolveImage({ stored: p.hero.image_url, storedCredit: `Launch Library 2 · ${p.hero.name.split("|").pop()?.trim()}` }) : null;
  const rate = s.flown ? Math.round((s.successes / s.flown) * 1000) / 10 : null;
  const active = s.last ? Date.now() - Date.parse(s.last) < 2 * 365 * 86_400_000 : false;

  const sentence = [
    `${a.name}${a.abbrev && a.abbrev !== a.name ? ` (${a.abbrev})` : ""} is ${a.agency_type ? `a ${a.agency_type.toLowerCase()} ` : "an "}organisation${nation ? ` from ${nation.name}` : ""}${a.founding_year ? `, founded in ${a.founding_year}` : ""}.`,
    s.flown
      ? ` It has launched ${s.flown.toLocaleString("en-US")} times${rate != null ? ` (${rate}% successful)` : ""}${s.first ? ` since ${year(s.first)}` : ""}${active ? (s.last12m ? `, ${s.last12m} of them in the last 12 months` : "") : s.last ? `; its last launch was in ${year(s.last)}` : ""}.`
      : " It hasn't launched a rocket itself.",
    p.satellite_count ? ` It operates ${p.satellite_count.toLocaleString("en-US")} catalogued satellites.` : "",
  ].join("");

  return (
    <div>
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          { name: "Agencies", path: "/agencies" },
          { name: a.name, path: `/agencies/${a.slug || params.id}` },
        ])}
      />

      <EntityHero
        back={{ href: "/agencies", label: "Agencies" }}
        image={image}
        imageAlt={p.hero ? `Latest ${a.name} launch: ${p.hero.name}` : a.name}
        eyebrow={[nation?.name ?? "International", a.agency_type, active ? "Flying now" : null].filter(Boolean).join(" · ")}
        title={a.name}
        sentence={sentence}
        facts={[
          { label: "Country", value: a.country_code ? <span className="inline-flex items-center gap-2"><Flag code={a.country_code} className="h-3 w-4 rounded-[2px]" />{nation?.name ?? a.country_code}</span> : null },
          { label: "Founded", value: a.founding_year },
          { label: "First launch", value: year(s.first) },
          { label: "Latest launch", value: s.last ? new Date(s.last).toISOString().slice(0, 10) : null },
          { label: "Website", value: a.website ? <a href={a.website} target="_blank" rel="noopener noreferrer" className="underline decoration-line-strong underline-offset-4 hover:text-accent">{a.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")} ↗</a> : null },
        ]}
        actions={
          p.upcoming[0] ? (
            <Link href={`/launches/${p.upcoming[0].id}`} className="btn btn-primary">
              Next launch →
            </Link>
          ) : undefined
        }
        corner={
          a.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={a.logo_url} alt={`${a.name} logo`} className="h-14 w-auto max-w-[160px] object-contain" />
          ) : null
        }
      />
      {p.hero && (
        <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">
          Photo: their latest launch,{" "}
          <Link href={`/launches/${p.hero.id}`} className="hover:text-ink">
            {p.hero.name.split("|").pop()?.trim()}
          </Link>
        </p>
      )}

      <StatStrip
        stats={[
          { label: "Launches", value: s.flown ? s.flown.toLocaleString("en-US") : null, accent: true },
          { label: "Success rate", value: rate != null ? `${rate}%` : null },
          { label: "Last 12 months", value: s.last12m || null },
          { label: "Scheduled", value: s.upcoming || null },
          { label: "Rockets flown", value: p.rockets.length || null },
          { label: "Satellites operated", value: p.satellite_count ? p.satellite_count.toLocaleString("en-US") : null },
        ]}
      />

      {a.description && (
        <Section kicker="Who they are" title="History">
          <p className="max-w-3xl text-lg font-light leading-relaxed text-ink-2">{a.description}</p>
        </Section>
      )}

      {s.flown > 0 && (
        <Section kicker="Flight record" title={`${s.flown.toLocaleString("en-US")} launches${s.failures ? `, ${s.failures} failed` : ""}`}>
          {p.years && (
            <div className="border border-line bg-surface/30 p-5">
              <YearBars years={p.years} />
            </div>
          )}
          <div className="mt-8 grid gap-10 lg:grid-cols-2">
            <div>
              <h3 className="mb-3 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3">Latest launches</h3>
              <LaunchList items={p.recent} />
            </div>
            <div>
              <h3 className="mb-3 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3">Coming up</h3>
              <LaunchList items={p.upcoming} empty="Nothing scheduled." />
            </div>
          </div>
        </Section>
      )}

      {p.rockets.length > 0 && (
        <Section kicker="Their fleet" title="Rockets they fly">
          <CardGrid items={p.rockets.map((r) => ({ href: `/rockets/${r.slug}`, title: r.name, caption: `${r.n} flights · last ${year(r.last)}`, image: r.image_url }))} />
        </Section>
      )}

      {p.built.length > 0 && (
        <Section kicker="Their engineering" title="Rockets they build">
          <CardGrid items={p.built.map((r) => ({ href: `/rockets/${r.slug}`, title: r.name, caption: r.total_launches ? `${r.total_launches} flights` : "not flown", image: r.image_url }))} />
        </Section>
      )}

      {p.sites.length > 0 && (
        <Section kicker="Where they launch" title={p.sites.length === 1 ? p.sites[0].name : `${p.sites.length} launch sites`}>
          <ul className="grid gap-2 md:grid-cols-2">
            {p.sites.map((site) => (
              <li key={site.id}>
                <Link href={`/launch-sites/${site.id}`} className="group block border border-line bg-surface/30 p-4 transition-colors hover:border-accent/50">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2 truncate text-ink group-hover:text-accent">
                      {site.country_code && <Flag code={site.country_code} className="h-2.5 w-3.5 shrink-0 rounded-[1px]" />}
                      {site.name}
                    </span>
                    <span className="font-mono text-sm tabular-nums text-ink-2">{site.n}</span>
                  </span>
                  <span className="mt-2 block h-1 bg-line">
                    <span className="block h-full bg-accent/70" style={{ width: `${(site.n / p.sites[0].n) * 100}%` }} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {p.satellites.length > 0 && (
        <Section kicker="In orbit" title={`${p.satellite_count.toLocaleString("en-US")} satellites operated`}>
          <CardGrid items={p.satellites.map((sat) => ({ href: `/satellites/${sat.slug}`, title: sat.name, caption: [sat.purpose, sat.launch_date?.slice(0, 4)].filter(Boolean).join(" · "), image: sat.image_url }))} />
        </Section>
      )}
    </div>
  );
}
