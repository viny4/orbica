import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { api } from "@/lib/api";
import { rpcSafe } from "@/lib/db";
import { resolveImage } from "@/lib/images";
import { JsonLd, breadcrumbSchema } from "@/components/JsonLd";
import { safe } from "@/components/EmptyState";
import { News } from "@/components/News";
import { ClientRocketPayloads } from "@/components/rockets/ClientRocketPayloads";
import RocketVisual from "@/components/rockets/RocketVisual";
import { Flag } from "@/components/Flag";
import { CardGrid, EntityHero, LaunchList, Section, SpecTable, StatStrip, num, type LaunchItem } from "@/components/entity/EntityParts";
import { YearBars } from "@/components/entity/YearBars";

export const runtime = "edge";

type Rocket = Record<string, any>;

interface Profile {
  family: { name: string; country_code: string | null; first_flight: string | null } | null;
  maker: { name: string; slug: string | null; logo_url: string | null; country_code: string | null } | null;
  stats: { flown: number; successes: number; failures: number; upcoming: number; first: string | null; last: string | null };
  years: Record<string, number> | null;
  recent: LaunchItem[];
  upcoming: LaunchItem[];
  sites: { id: string; name: string; n: number }[];
  siblings: { slug: string; name: string; image_url: string | null; total_launches: number | null }[];
  landings: { attempts: number; successes: number } | null;
}

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  // null → doesn't exist: 404 before streaming begins (real status code).
  const rocket = await api.rocket(params.id).catch(() => undefined);
  if (rocket === null) notFound();
  if (!rocket) return { title: "Rocket — Orbica" };
  const family = rocket.family?.name ? `${rocket.family.name} family` : "";
  const manufacturer = rocket.manufacturer?.name || "";
  const desc = [manufacturer, family, rocket.status ? `Status: ${rocket.status}` : ""].filter(Boolean).join(" · ");
  return {
    title: `${rocket.name} — Orbica`,
    description: `Details and specifications for the ${rocket.name} launch vehicle. ${desc}`,
    alternates: { canonical: `https://orbica.space/rockets/${rocket.slug || params.id}` },
  };
}

const STAGE_LABEL: Record<number, string> = { 0: "Boosters", 1: "First stage", 2: "Second stage", 3: "Third stage" };
const year = (iso: string | null | undefined) => (iso ? new Date(iso).getUTCFullYear() : null);

// A rocket as a story: the real photograph, what it is in one sentence, its
// record, the machine itself (photo / 3D model + specs + engines), every year
// it flew, where it flies from, its family, and the payloads it carried.
export default async function RocketDetailPage({ params }: { params: { id: string } }) {
  const [rocket, articles, payloads] = await Promise.all([
    api.rocket(params.id) as Promise<Rocket | null>,
    safe(api.rocketArticles(params.id), []),
    safe(api.rocketPayloads(params.id), []),
  ]);
  if (!rocket) notFound();
  const slug = String(rocket.slug || params.id);
  const profile = await rpcSafe<Profile | null>("api_rocket_profile", { p1: slug }, null, 900);

  const engines = (rocket.engines ?? []) as Record<string, any>[];
  const stages = [...new Set(engines.map((e) => e.stage as number))].sort((a, b) => a - b);
  const thrustOf = (e: Record<string, any>) => e.thrust_sl_kn ?? e.thrust_vac_kn;
  // An image the provenance job found (Wikimedia Commons) carries its own
  // author, licence and source page; otherwise it is Launch Library 2's.
  const prov = await rpcSafe<{ url: string; source: string; source_url: string | null; credit: string | null; license: string | null } | null>(
    "api_entity_image",
    { p_type: "rocket", p_id: String(rocket.id) },
    null,
    3600,
  );
  const fromProv = prov && prov.url === rocket.image_url;
  const credit = fromProv
    ? [prov.credit, prov.license, "Wikimedia Commons"].filter(Boolean).join(" · ")
    : [rocket.image_credit, rocket.image_license_name].filter(Boolean).join(" · ") || null;
  const resolved = await resolveImage({ stored: rocket.image_url, storedCredit: credit ?? "Launch Library 2" });
  const image = resolved && fromProv ? { ...resolved, license: prov.license, sourceUrl: prov.source_url } : resolved;

  const s = profile?.stats;
  const flown = s?.flown ?? Number(rocket.total_launches ?? 0);
  const successes = s?.successes ?? Number(rocket.successful_launches ?? 0);
  const rate = flown ? Math.round((successes / flown) * 1000) / 10 : null;
  const family = (rocket.family?.name as string | undefined) ?? profile?.family?.name;
  const maker = (rocket.manufacturer?.name as string | undefined) ?? profile?.maker?.name;
  const makerSlug = (rocket.manufacturer?.slug as string | undefined) ?? profile?.maker?.slug ?? undefined;
  const country = profile?.maker?.country_code ?? profile?.family?.country_code ?? null;
  const active = rocket.status === "active";
  const landings = profile?.landings && profile.landings.attempts > 0 ? profile.landings : null;

  const sentence = [
    `${rocket.name} is ${maker ? `${maker}'s` : "a"} ${rocket.stages ? `${rocket.stages}-stage ` : ""}${rocket.reusable ? "reusable " : ""}launch vehicle${family && family !== rocket.name ? ` from the ${family} family` : ""}.`,
    flown
      ? ` It has flown ${flown.toLocaleString("en-US")} time${flown === 1 ? "" : "s"}${rate != null ? ` with a ${rate}% success rate` : ""}${s?.first ? `, first in ${year(s.first)}` : ""}${active ? ", and it is still flying" : s?.last ? `; its last flight was in ${year(s.last)}` : ""}.`
      : " It hasn't flown yet.",
    landings ? ` Its boosters have landed ${landings.successes.toLocaleString("en-US")} times.` : "",
  ].join("");

  const specs: [string, React.ReactNode][] = [
    ["Status", rocket.status],
    ["Height", num(rocket.height_m, 1) && `${num(rocket.height_m, 1)} m`],
    ["Diameter", num(rocket.diameter_m, 2) && `${num(rocket.diameter_m, 2)} m`],
    ["Mass at lift-off", num(rocket.mass_kg) && `${num(rocket.mass_kg)} kg`],
    ["Stages", rocket.stages],
    ["Propellants", [rocket.propellant_1, rocket.propellant_2].filter(Boolean).join(" / ") || null],
    ["Thrust at lift-off", num(rocket.thrust_kn) && `${num(rocket.thrust_kn)} kN`],
    ["Payload to low orbit", num(rocket.payload_leo_kg) && `${num(rocket.payload_leo_kg)} kg`],
    ["Payload to sun-synchronous", num(rocket.payload_sso_kg) && `${num(rocket.payload_sso_kg)} kg`],
    ["Payload to geostationary transfer", num(rocket.payload_gto_kg) && `${num(rocket.payload_gto_kg)} kg`],
    ["Payload to the Moon", num(rocket.payload_tli_kg) && `${num(rocket.payload_tli_kg)} kg`],
    ["Reusable", rocket.reusable == null ? null : rocket.reusable ? rocket.reuse_type || "Yes" : "No"],
    ["First flight", rocket.first_flight],
    ["Last flight", rocket.last_flight],
  ];

  return (
    <div>
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          { name: "Rockets", path: "/rockets" },
          { name: String(rocket.name), path: `/rockets/${slug}` },
        ])}
      />

      <EntityHero
        back={{ href: "/rockets", label: "Rockets" }}
        image={image}
        imageAlt={`${rocket.name} launch vehicle`}
        eyebrow={[family && family !== rocket.name ? `${family} family` : "Launch vehicle", active ? "Active" : rocket.status].filter(Boolean).join(" · ")}
        title={String(rocket.name)}
        sentence={sentence}
        facts={[
          { label: "Built by", value: maker ? makerSlug ? <Link href={`/agencies/${makerSlug}`} className="underline decoration-line-strong underline-offset-4 hover:text-accent">{maker}</Link> : maker : null },
          { label: "Country", value: country ? <span className="inline-flex items-center gap-2"><Flag code={country} className="h-3 w-4 rounded-[2px]" />{country}</span> : null },
          { label: "First flight", value: rocket.first_flight ?? (s?.first ? new Date(s.first).toISOString().slice(0, 10) : null) },
          { label: "Reusable", value: rocket.reusable == null ? null : rocket.reusable ? "Yes" : "No" },
        ]}
        actions={
          <>
            {profile?.upcoming?.[0] && (
              <Link href={`/launches/${profile.upcoming[0].id}`} className="btn btn-primary">
                Next flight →
              </Link>
            )}
            <Link href={`/compare?r=${encodeURIComponent(slug)}`} className="btn btn-secondary">
              Compare
            </Link>
          </>
        }
        corner={
          profile?.maker?.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={profile.maker.logo_url} alt={maker ?? ""} className="h-12 w-auto max-w-[140px] object-contain opacity-90" />
          ) : null
        }
      />

      <StatStrip
        stats={[
          { label: "Flights", value: flown ? flown.toLocaleString("en-US") : null, accent: true },
          { label: "Success rate", value: rate != null ? `${rate}%` : null },
          { label: "Height", value: num(rocket.height_m, 1), unit: "m" },
          { label: "To low orbit", value: num(rocket.payload_leo_kg), unit: "kg" },
          { label: "Landings", value: landings ? `${landings.successes}/${landings.attempts}` : null },
          { label: "Scheduled", value: s?.upcoming ? s.upcoming : null },
        ]}
      />

      <Section kicker="The machine" title="Built for orbit">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start">
          <RocketVisual
            imageUrl={rocket.image_url}
            credit={credit}
            spec={{
              name: String(rocket.name),
              family,
              height_m: rocket.height_m,
              diameter_m: rocket.diameter_m,
              stages: rocket.stages,
              thrust_kn: rocket.thrust_kn,
              reusable: rocket.reusable,
              engineCount: engines.filter((e) => e.stage === 1).reduce((n, e) => n + (Number(e.engine_count) || 0), 0),
            }}
          />
          <div>
            {rocket.description && <p className="mb-6 text-lg font-light leading-relaxed text-ink-2">{String(rocket.description)}</p>}
            <h3 className="mb-3 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3">Specifications</h3>
            <SpecTable rows={specs} />
          </div>
        </div>
      </Section>

      {engines.length > 0 && (
        <Section kicker="Propulsion" title="Engines, stage by stage">
          <div className="space-y-8">
            {stages.map((st) => (
              <div key={st}>
                <h3 className="mb-3 font-mono text-[10px] uppercase tracking-[0.25em] text-ink-3">{STAGE_LABEL[st] ?? `Stage ${st}`}</h3>
                <div className="grid gap-3 md:grid-cols-2">
                  {engines
                    .filter((e) => e.stage === st)
                    .map((e, i) => (
                      <div key={i} className="border border-line bg-surface/40 p-5">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-lg font-light text-ink">
                            {e.engine_count > 1 && <span className="mr-2 font-mono text-accent">{e.engine_count}×</span>}
                            {e.name}
                          </span>
                          {thrustOf(e) && <span className="shrink-0 font-mono text-sm text-ink-2">{num(thrustOf(e))} kN</span>}
                        </div>
                        <p className="mt-1.5 font-mono text-[11px] uppercase tracking-wide text-ink-4">{[e.propellant, e.cycle].filter(Boolean).join(" · ")}</p>
                        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3">
                          {e.manufacturer && <span>{e.manufacturer}</span>}
                          {e.isp_vac_s && <span>Isp {e.isp_vac_s} s (vacuum)</span>}
                          {e.first_flight && <span>since {e.first_flight}</span>}
                          {e.note && <span className="italic">{e.note}</span>}
                        </p>
                      </div>
                    ))}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {profile && (flown > 0 || profile.upcoming.length > 0) && (
        <Section kicker="Flight record" title={flown ? `${flown.toLocaleString("en-US")} flights${s?.failures ? `, ${s.failures} failed` : ""}` : "Scheduled flights"}>
          {profile.years && (
            <div className="border border-line bg-surface/30 p-5">
              <YearBars years={profile.years} label="Flights" />
            </div>
          )}
          <div className="mt-8 grid gap-10 lg:grid-cols-2">
            <div>
              <h3 className="mb-3 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3">Latest flights</h3>
              <LaunchList items={profile.recent} empty="No flights yet." />
            </div>
            <div>
              <h3 className="mb-3 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3">Coming up</h3>
              <LaunchList items={profile.upcoming} empty="Nothing scheduled." />
            </div>
          </div>
        </Section>
      )}

      {profile && profile.sites.length > 0 && (
        <Section kicker="Where it flies from" title={profile.sites.length === 1 ? profile.sites[0].name : `${profile.sites.length} launch sites`}>
          <ul className="grid gap-2 md:grid-cols-2">
            {profile.sites.map((site) => (
              <li key={site.id}>
                <Link href={`/launch-sites/${site.id}`} className="group block border border-line bg-surface/30 p-4 transition-colors hover:border-accent/50">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-ink group-hover:text-accent">{site.name}</span>
                    <span className="font-mono text-sm tabular-nums text-ink-2">{site.n}</span>
                  </span>
                  <span className="mt-2 block h-1 bg-line">
                    <span className="block h-full bg-accent/70" style={{ width: `${(site.n / profile.sites[0].n) * 100}%` }} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {profile && profile.siblings.length > 0 && (
        <Section kicker="The family" title={family ? `More from the ${family} family` : "Related vehicles"}>
          <CardGrid items={profile.siblings.map((r) => ({ href: `/rockets/${r.slug}`, title: r.name, caption: r.total_launches ? `${r.total_launches} flights` : "not flown", image: r.image_url }))} />
        </Section>
      )}

      <ClientRocketPayloads rocketId={rocket.id} initialPayloads={payloads as any} />

      <News articles={articles} />
    </div>
  );
}
