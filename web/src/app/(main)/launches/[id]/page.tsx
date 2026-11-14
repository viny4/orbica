import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { api, getLaunchTitle, isUuid } from "@/lib/api";
import { Chip, Outcome, SectionHeader, SpecList, outcomeKey, outcomeLabel } from "@/components/ui";
import { DossierPanel, DossierStat, MissionTimeline } from "@/components/satellites/Dossier";
import RocketVisual from "@/components/rockets/RocketVisual";
import { Flag } from "@/components/Flag";
import { Countdown } from "@/components/Countdown";
import { FlightTimeline, type FlightEvent } from "@/components/launches/FlightTimeline";
import { JsonLd, breadcrumbSchema } from "@/components/JsonLd";
import { YouTubeFacade } from "@/components/YouTubeFacade";
import { youTubeId } from "@/lib/youtube";

export const runtime = "edge";

type Launch = Record<string, any>;

// Launch ids are UUIDs; anything else is a 404 without touching the database.
async function load(id: string): Promise<Launch | null> {
  return isUuid(id) ? api.launch(id) : null;
}

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const launch = await load(params.id).catch(() => undefined);
  if (launch === null) notFound();
  if (!launch) return { title: "Launch — Orbica" };
  const rocketName = launch.rocket?.name ?? "Unknown rocket";
  const title = getLaunchTitle(launch.mission_name, launch.name, rocketName);
  return {
    title: `${title} — Orbica`,
    description: `Mission details for ${title}, launched aboard ${rocketName}. Outcome: ${outcomeLabel(launch.outcome)}.`,
    alternates: { canonical: `https://orbica.space/launches/${params.id}` },
  };
}

function fmtDateTime(d?: string | null) {
  if (!d) return null;
  return new Date(d).toLocaleString("en-US", {
    year: "numeric", month: "long", day: "numeric",
    hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short",
  });
}

export default async function LaunchDetailPage({ params }: { params: { id: string } }) {
  const launch = await load(params.id);
  if (!launch) notFound();

  const rocket = launch.rocket as Record<string, any> | null;
  const agency = launch.agency as Record<string, any> | null;
  const site = launch.launch_site as Record<string, any> | null;
  const payloads: any[] = Array.isArray(launch.payloads) ? launch.payloads : [];
  const year = launch.launch_year as number | null;

  const cleanedTitle = getLaunchTitle(launch.mission_name, launch.name, rocket?.name);
  const isUnknown = !launch.mission_name || launch.mission_name.toLowerCase().includes("unknown payload") || launch.mission_name.toLowerCase() === "unknown";
  const videoId = youTubeId(launch.video_url);
  const key = outcomeKey(launch.outcome);

  const upcoming = key === "upcoming";
  const timeline: FlightEvent[] = Array.isArray(launch.timeline) ? launch.timeline : [];
  const boosters: Record<string, any>[] = Array.isArray(launch.boosters) ? launch.boosters : [];
  const webcasts: { url: string; title?: string | null; publisher?: string | null }[] = Array.isArray(launch.webcasts) ? launch.webcasts : [];
  const failed = key === "failure" || key === "partial_failure";
  const when = launch.launch_time ? new Date(launch.launch_time) : null;
  const dateText = when
    ? when.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })
    : null;
  const timeText = when ? when.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC" : null;

  // One plain-English sentence from the record.
  const missionName = isUnknown ? "a classified payload" : launch.mission_name;
  const provider = agency?.name ?? "The provider";
  const orbitText = launch.orbit_achieved || payloads.find((p) => p.orbit_type)?.orbit_type || null;
  let story = upcoming
    ? `${provider} plans to launch ${missionName}${rocket?.name ? ` aboard ${rocket.name}` : ""}${site?.name ? ` from ${site.name}` : ""}${dateText ? `, targeting ${dateText} at ${timeText}` : ""}.`
    : `On ${dateText ?? "an unknown date"}${timeText ? ` at ${timeText}` : ""}, ${provider} launched ${missionName}${rocket?.name ? ` aboard ${rocket.name}` : ""}${site?.name ? ` from ${site.name}` : ""}.`;
  if (!upcoming) {
    if (failed) story += key === "partial_failure" ? " The flight was a partial failure." : " The flight failed.";
    else if (key === "success") story += ` The flight was a success${payloads.length ? `, carrying ${payloads.length} catalogued payload${payloads.length > 1 ? "s" : ""}` : ""}${orbitText ? ` to ${orbitText}` : ""}.`;
  }

  // Headline numbers: time since/until, and the vehicle's record.
  const days = when ? Math.round((Date.now() - when.getTime()) / 86400000) : null;
  const sinceText = days == null ? "—" : upcoming ? null : days >= 730 ? `${(days / 365.25).toFixed(1)} yr` : `${days.toLocaleString()} d`;
  const flights = rocket?.total_launches != null ? Number(rocket.total_launches) : null;
  const successRate = flights && rocket?.successful_launches != null ? Math.round((Number(rocket.successful_launches) / flights) * 100) : null;

  const overview: [string, React.ReactNode][] = [
    ["Date / time", fmtDateTime(launch.launch_time)],
    ["Outcome", <Outcome key="o" outcome={launch.outcome} />],
    ["Launch site", site?.name],
    ["Mission", isUnknown ? "Classified" : launch.mission_name],
    ["Mission type", isUnknown ? "Classified" : launch.mission_type],
    ["Orbit achieved", launch.orbit_achieved],
  ];
  const vehicleRows: [string, React.ReactNode][] = rocket
    ? [
        ["Vehicle", rocket.slug ? <Link key="v" href={`/rockets/${rocket.slug}`} className="text-accent hover:underline underline-offset-4">{rocket.name} →</Link> : rocket.name],
        ["Height", rocket.height_m && `${Number(rocket.height_m)} m`],
        ["Diameter", rocket.diameter_m && `${Number(rocket.diameter_m)} m`],
        ["Stages", rocket.stages],
        ["To low Earth orbit", rocket.payload_leo_kg && `${Number(rocket.payload_leo_kg).toLocaleString()} kg`],
        ["To GTO", rocket.payload_gto_kg && `${Number(rocket.payload_gto_kg).toLocaleString()} kg`],
        ["Reusable", rocket.reusable == null ? null : rocket.reusable ? "Yes" : "No"],
        ["Track record", flights ? `${flights.toLocaleString()} flights${successRate != null ? ` · ${successRate}% success` : ""}` : null],
      ]
    : [];
  const providerRows: [string, React.ReactNode][] = agency
    ? [
        ["Provider", agency.slug ? <Link key="a" href={`/agencies/${agency.slug}`} className="text-accent hover:underline underline-offset-4">{agency.name} →</Link> : agency.name],
        ["Country", agency.country_code ? <span key="c" className="inline-flex items-center gap-2"><Flag code={agency.country_code} className="h-3 w-4 rounded-[2px]" />{agency.country_code}</span> : null],
        ["Type", agency.agency_type],
        ["Founded", agency.founding_year],
        ["Launches (all time)", agency.total_launches && Number(agency.total_launches).toLocaleString()],
      ]
    : [];

  return (
    <div>
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          ...(year ? [{ name: `${year}`, path: `/timeline/${year}` }] : [{ name: "Timeline", path: "/timeline" }]),
          { name: cleanedTitle, path: `/launches/${params.id}` },
        ])}
      />

      {/* ── Mission header ─────────────────────────────────────────── */}
      <header>
        <Link href={year ? `/timeline/${year}` : "/timeline"} className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3 hover:text-ink">
          ← {year ?? "Timeline"}
        </Link>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <span className="eyebrow">{["Launch", year, agency?.name].filter(Boolean).join(" · ")}</span>
          <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-2">
            <span className="relative flex h-2 w-2">
              {upcoming && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent/70" />}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${upcoming ? "bg-accent" : failed ? "bg-danger" : key === "success" ? "bg-success" : "bg-ink-4"}`} />
            </span>
            {outcomeLabel(launch.outcome)}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-6">
          <div className="flex items-center gap-5">
            {launch.mission_patch_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={launch.mission_patch_url} alt={`${cleanedTitle} mission patch`} className="rise h-20 w-20 shrink-0 object-contain drop-shadow-[0_0_18px_rgb(255_104_91/0.25)] sm:h-24 sm:w-24" loading="eager" />
            )}
            <h1 className="rise text-title font-light uppercase tracking-tight">{cleanedTitle}</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            {videoId ? (
              <a href="#webcast" className="btn btn-primary">▶ Watch the launch</a>
            ) : launch.video_url ? (
              <a href={launch.video_url} target="_blank" rel="noopener noreferrer" className="btn btn-primary">▶ Watch ↗</a>
            ) : null}
            {launch.article_url && (
              <a href={launch.article_url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">Article ↗</a>
            )}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Chip tone={key === "success" ? "success" : failed ? "danger" : upcoming ? "accent" : "muted"}>{outcomeLabel(launch.outcome)}</Chip>
          {rocket?.name && <Chip>{rocket.name}</Chip>}
          {orbitText && <Chip>{orbitText}</Chip>}
          {!isUnknown && launch.mission_type && <Chip>{launch.mission_type}</Chip>}
          {upcoming && launch.weather_probability != null && <Chip tone="accent">Weather {launch.weather_probability}% go</Chip>}
        </div>
        <p className="rise mt-6 max-w-3xl text-lg font-light leading-relaxed text-ink-2" style={{ ["--i" as string]: 2 }}>
          {story}
        </p>
        {launch.mission_description && (
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink-3">{launch.mission_description}</p>
        )}
      </header>

      {/* ── Headline numbers ───────────────────────────────────────── */}
      <div className="mt-10 grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4">
        {upcoming && launch.launch_time ? (
          <div className="bg-surface px-5 py-4">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">Liftoff in</div>
            <div className="mt-2 text-xl"><Countdown target={launch.launch_time} /></div>
          </div>
        ) : (
          <DossierStat label="Launched" value={sinceText ?? "—"} unit={sinceText && sinceText !== "—" ? "ago" : undefined} accent />
        )}
        <DossierStat label="Payloads" value={payloads.length || "—"} />
        <DossierStat label="Rocket height" value={rocket?.height_m ? Number(rocket.height_m) : "—"} unit={rocket?.height_m ? "m" : undefined} />
        <DossierStat label="Vehicle flights" value={flights ? flights.toLocaleString() : "—"} unit={successRate != null ? `· ${successRate}% ok` : undefined} />
      </div>

      {/* ── Vehicle (photo · 3D · ascent) + mission timeline ───────── */}
      <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        {rocket ? (
          <RocketVisual
            spec={{ name: rocket.name, height_m: rocket.height_m, diameter_m: rocket.diameter_m, stages: rocket.stages, thrust_kn: rocket.thrust_kn, reusable: rocket.reusable }}
            imageUrl={rocket.image_url}
            realEvents={timeline}
          />
        ) : (
          <div className="grid aspect-[4/3] place-items-center border border-line bg-surface font-mono text-xs uppercase tracking-[0.2em] text-ink-4">Vehicle unknown</div>
        )}
        <div className="space-y-8">
          <DossierPanel title="Mission timeline" index="01">
            <MissionTimeline
              steps={[
                { label: upcoming ? "Planned liftoff" : "Liftoff", date: fmtDateTime(launch.launch_time), detail: [rocket?.name, site?.name].filter(Boolean).join(" · ") || undefined, state: upcoming ? "now" : "done" },
                ...(!upcoming && !failed && orbitText ? [{ label: "Reached orbit", date: null, detail: orbitText, state: "done" as const }] : []),
                ...(!upcoming && payloads.length ? [{ label: "Payloads deployed", date: null, detail: `${payloads.length} catalogued object${payloads.length > 1 ? "s" : ""}`, state: "done" as const }] : []),
                ...(failed ? [{ label: key === "partial_failure" ? "Partial failure" : "Failure", date: null, detail: launch.failure_reason || "No failure details published.", state: "end" as const }] : []),
              ]}
            />
          </DossierPanel>
          <DossierPanel title="Overview" index="02">
            <SpecList rows={overview} />
          </DossierPanel>
        </div>
      </div>

      {/* ── Vehicle + provider ─────────────────────────────────────── */}
      {(vehicleRows.length > 0 || providerRows.length > 0) && (
        <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-2">
          {vehicleRows.length > 0 && (
            <DossierPanel title="Launch vehicle" index="03">
              <SpecList rows={vehicleRows} />
            </DossierPanel>
          )}
          {providerRows.length > 0 && (
            <DossierPanel title="Launch provider" index="04">
              {agency?.logo_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={agency.logo_url} alt="" className="mb-4 h-10 w-auto max-w-[160px] object-contain opacity-90" loading="lazy" />
              )}
              <SpecList rows={providerRows} />
            </DossierPanel>
          )}
        </div>
      )}

      {/* ── What happened, step by step ──────────────────────────── */}
      {timeline.length > 0 && (
        <section className="mt-8">
          <DossierPanel title={upcoming ? "Planned flight timeline" : "Flight timeline"} index="05">
            <FlightTimeline events={timeline} />
          </DossierPanel>
        </section>
      )}

      {boosters.length > 0 && (
        <section className="mt-8">
          <DossierPanel title={boosters.length > 1 ? "Boosters & recovery" : "Booster & recovery"} index="06">
            <div className={`grid gap-4 ${boosters.length > 1 ? "md:grid-cols-2 xl:grid-cols-3" : ""}`}>
              {boosters.map((b) => {
                const landed = b.landing_attempt && b.landing_success;
                const lost = b.landing_attempt && b.landing_success === false;
                return (
                  <div key={b.seq} className="border border-line bg-void/40 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">{b.stage_type ?? "Booster"}</div>
                        <div className="mt-1 text-2xl font-light">{b.serial ?? "Unknown booster"}</div>
                      </div>
                      <span
                        className={`border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.16em] ${
                          landed ? "border-success/40 text-success" : lost ? "border-danger/40 text-danger" : "border-line-strong text-ink-3"
                        }`}
                      >
                        {landed ? "Landed" : lost ? "Landing failed" : b.landing_attempt === false ? "Expended" : "No data"}
                      </span>
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                      {b.booster_flight != null && (
                        <div>
                          <dt className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-4">This flight</dt>
                          <dd className="mt-0.5 text-ink">#{b.booster_flight}{b.booster_total_flights ? ` of ${b.booster_total_flights}` : ""}</dd>
                        </div>
                      )}
                      {b.reused != null && (
                        <div>
                          <dt className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-4">Reused</dt>
                          <dd className="mt-0.5 text-ink">{b.reused ? `Yes${b.turnaround_days != null ? ` · ${b.turnaround_days} d turnaround` : ""}` : "No · first flight"}</dd>
                        </div>
                      )}
                      {(b.landing_location || b.landing_type_name) && (
                        <div className="col-span-2">
                          <dt className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-4">Landing</dt>
                          <dd className="mt-0.5 text-ink">{[b.landing_location, b.landing_type_name].filter(Boolean).join(" · ")}</dd>
                        </div>
                      )}
                    </dl>
                    {b.landing_description && <p className="mt-3 text-xs leading-relaxed text-ink-3">{b.landing_description}</p>}
                  </div>
                );
              })}
            </div>
          </DossierPanel>
        </section>
      )}

      {webcasts.length > 1 && (
        <section className="mt-8">
          <DossierPanel title="Webcasts" index="07">
            <ul className="divide-y divide-line">
              {webcasts.map((w) => (
                <li key={w.url}>
                  <a href={w.url} target="_blank" rel="noopener noreferrer" className="group flex items-center justify-between gap-4 py-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-ink group-hover:text-accent">{w.title || w.url}</span>
                      {w.publisher && <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">{w.publisher}</span>}
                    </span>
                    <span aria-hidden className="text-ink-4 group-hover:text-accent">↗</span>
                  </a>
                </li>
              ))}
            </ul>
          </DossierPanel>
        </section>
      )}

      {videoId && (
        <section id="webcast" className="mt-14 scroll-mt-24">
          <SectionHeader title="Webcast" />
          <div className="relative mx-auto aspect-video w-full max-w-4xl overflow-hidden border border-line bg-black">
            <YouTubeFacade id={videoId} title={`${cleanedTitle} webcast`} />
          </div>
        </section>
      )}

      {/* payloads — connects to the satellites */}
      {payloads.length > 0 && (
        <section className="mt-16">
          <SectionHeader title="Payloads deployed" count={payloads.length} />
          <div className="tile-grid sm:grid-cols-2 lg:grid-cols-3">
            {payloads.map((s) => (
              <Link key={s.id} href={`/satellites/${s.slug ?? s.id}`} className="tile group flex items-center justify-between gap-3 p-4">
                <span className="min-w-0">
                  <span className="block truncate font-light transition-colors group-hover:text-accent">{s.name}</span>
                  <span className="mt-1 block font-mono text-[10px] uppercase tracking-wide text-ink-4">
                    {s.constellation ? `${s.constellation} · ` : ""}
                    {s.orbit_type ?? s.purpose ?? "payload"}
                    {s.norad_id ? ` · NORAD ${s.norad_id}` : ""}
                  </span>
                </span>
                <span aria-hidden className="text-ink-4 transition-transform group-hover:translate-x-1 group-hover:text-accent">→</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
