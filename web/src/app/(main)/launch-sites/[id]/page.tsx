import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { rpcSafe } from "@/lib/db";
import { resolveImage } from "@/lib/images";
import { JsonLd, breadcrumbSchema } from "@/components/JsonLd";
import { Flag } from "@/components/Flag";
import { country } from "@/lib/flags";
import { CardGrid, EntityHero, LaunchList, Section, StatStrip, type LaunchItem } from "@/components/entity/EntityParts";
import { YearBars } from "@/components/entity/YearBars";
import PadImagery from "@/components/sites/PadImagery";

export const runtime = "edge";

interface Profile {
  site: { id: string; name: string; code: string | null; country_code: string | null; active: boolean | null; altitude_m: number | null; description: string | null; lat: number | null; lng: number | null };
  operator: { name: string; slug: string | null; logo_url: string | null } | null;
  stats: { flown: number; successes: number; failures: number; upcoming: number; first: string | null; last: string | null };
  first_launch: { id: string; name: string; launch_time: string } | null;
  years: Record<string, number> | null;
  hero: { id: string; name: string; launch_time: string; image_url: string } | null;
  rockets: { slug: string; name: string; image_url: string | null; n: number }[];
  agencies: { slug: string; name: string; logo_url: string | null; n: number }[];
  recent: LaunchItem[];
  upcoming: LaunchItem[];
}

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const load = (id: string) => (isUuid(id) ? rpcSafe<Profile | null>("api_launch_site_profile", { p1: id }, null, 900) : Promise.resolve(null));
const year = (iso: string | null | undefined) => (iso ? new Date(iso).getUTCFullYear() : null);

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const p = await load(params.id);
  if (!p) notFound();
  return {
    title: `${p.site.name} — launch site — Orbica`,
    description: `${p.site.name}: ${p.stats.flown} launches${p.stats.first ? ` since ${year(p.stats.first)}` : ""}, the rockets that fly from it, real imagery of the pad and what's scheduled next.`,
    alternates: { canonical: `https://orbica.space/launch-sites/${params.id}` },
  };
}

// A launch site as a story: its latest launch photo, the pad from orbit, its
// record by year, the rockets and providers that fly from it, and its next
// and latest launches.
export default async function LaunchSitePage({ params }: { params: { id: string } }) {
  const p = await load(params.id);
  if (!p) notFound();
  const { site, stats: s } = p;
  const nation = country(site.country_code);
  const image = p.hero ? await resolveImage({ stored: p.hero.image_url, storedCredit: `Launch Library 2 · ${p.hero.name.split("|").pop()?.trim()}` }) : null;
  const rate = s.flown ? Math.round((s.successes / s.flown) * 1000) / 10 : null;
  const sentence = s.flown
    ? `${site.name}${nation ? ` in ${nation.name}` : ""} has launched ${s.flown.toLocaleString("en-US")} rocket${s.flown === 1 ? "" : "s"}${s.first ? ` since ${year(s.first)}` : ""}${rate != null ? `, ${rate}% of them successfully` : ""}.${p.rockets[0] ? ` Its most frequent rocket is ${p.rockets[0].name} (${p.rockets[0].n} flights).` : ""}${s.upcoming ? ` ${s.upcoming} more launch${s.upcoming === 1 ? " is" : "es are"} scheduled.` : ""}`
    : `${site.name}${nation ? ` in ${nation.name}` : ""} has no recorded orbital launches yet.`;

  return (
    <div>
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          { name: "Launch sites", path: "/launch-sites" },
          { name: site.name, path: `/launch-sites/${site.id}` },
        ])}
      />

      <EntityHero
        back={{ href: "/launch-sites", label: "Launch sites" }}
        image={image}
        imageAlt={p.hero ? `A launch from ${site.name}: ${p.hero.name}` : site.name}
        eyebrow={["Launch site", nation?.name, site.active === false ? "Inactive" : s.upcoming ? "Active" : null].filter(Boolean).join(" · ")}
        title={site.name}
        sentence={sentence}
        facts={[
          { label: "Country", value: site.country_code ? <span className="inline-flex items-center gap-2"><Flag code={site.country_code} className="h-3 w-4 rounded-[2px]" />{nation?.name ?? site.country_code}</span> : null },
          { label: "Operator", value: p.operator ? p.operator.slug ? <Link href={`/agencies/${p.operator.slug}`} className="underline decoration-line-strong underline-offset-4 hover:text-accent">{p.operator.name}</Link> : p.operator.name : null },
          { label: "First launch", value: p.first_launch ? <Link href={`/launches/${p.first_launch.id}`} className="underline decoration-line-strong underline-offset-4 hover:text-accent">{new Date(p.first_launch.launch_time).toISOString().slice(0, 10)}</Link> : null },
          { label: "Coordinates", value: site.lat != null && site.lng != null ? `${site.lat.toFixed(3)}, ${site.lng.toFixed(3)}` : null },
        ]}
        actions={
          <>
            {p.upcoming[0] && (
              <Link href={`/launches/${p.upcoming[0].id}`} className="btn btn-primary">
                Next launch →
              </Link>
            )}
            {site.lat != null && site.lng != null && (
              <Link href={`/sky?lat=${site.lat.toFixed(4)}&lng=${site.lng.toFixed(4)}&n=${encodeURIComponent(site.name)}`} className="btn btn-secondary">
                Satellites over this pad
              </Link>
            )}
          </>
        }
      />

      <StatStrip
        stats={[
          { label: "Launches", value: s.flown ? s.flown.toLocaleString("en-US") : null, accent: true },
          { label: "Success rate", value: rate != null ? `${rate}%` : null },
          { label: "Scheduled", value: s.upcoming || null },
          { label: "Rockets flown", value: p.rockets.length || null },
          { label: "Providers", value: p.agencies.length || null },
          { label: "Latest", value: year(s.last) },
        ]}
      />

      {site.lat != null && site.lng != null && (
        <Section kicker="From orbit" title="The pad and its surroundings">
          <PadImagery lat={site.lat} lng={site.lng} name={site.name} />
          {site.description && <p className="mt-6 max-w-3xl text-lg font-light leading-relaxed text-ink-2">{site.description}</p>}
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
        <Section kicker="What flies from here" title="Rockets">
          <CardGrid items={p.rockets.map((r) => ({ href: `/rockets/${r.slug}`, title: r.name, caption: `${r.n} launches from here`, image: r.image_url }))} />
        </Section>
      )}

      {p.agencies.length > 0 && (
        <Section kicker="Who launches here" title="Providers">
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {p.agencies.map((a) => (
              <li key={a.slug}>
                <Link href={`/agencies/${a.slug}`} className="group flex items-center gap-3 border border-line bg-surface/30 p-3 transition-colors hover:border-accent/50">
                  {a.logo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.logo_url} alt="" loading="lazy" className="h-8 w-8 shrink-0 object-contain" />
                  ) : (
                    <span className="h-8 w-8 shrink-0 border border-line" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink group-hover:text-accent">{a.name}</span>
                    <span className="font-mono text-[10px] text-ink-4">{a.n} launches</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
