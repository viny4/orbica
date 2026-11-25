import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { api, getLaunchTitle, isUuid } from "@/lib/api";
import { outcomeKey, outcomeLabel } from "@/components/ui";
import RocketVisual from "@/components/rockets/RocketVisual";
import { Flag } from "@/components/Flag";
import { Countdown } from "@/components/Countdown";
import { FlightTimeline, type FlightEvent } from "@/components/launches/FlightTimeline";
import { LaunchPlayer } from "@/components/launches/LaunchPlayer";
import { JsonLd, breadcrumbSchema } from "@/components/JsonLd";
import { pickWebcast, youTubeId } from "@/lib/youtube";
import LaunchHistory from "@/components/launches/LaunchHistory";

export const runtime = "edge";

type Launch = Record<string, any>;

// Launch ids are UUIDs; anything else is a 404 without touching the database.
// LL2 fills gaps with placeholders ("Unknown", "Unknown Launch Vehicle", "Unknown Pad"); drop them so the page treats them as missing.
const isPlaceholder = (o: unknown) => {
  const n = (o as { name?: unknown } | null)?.name;
  return typeof n !== "string" || !n.trim() || /^unknown\b/i.test(n.trim());
};
async function load(id: string): Promise<Launch | null> {
  if (!isUuid(id)) return null;
  const l = await api.launch(id);
  if (!l) return l;
  return {
    ...l,
    name: l.name?.replace(/^\s*Unknown\s*\|\s*/i, "") ?? l.name,
    rocket: isPlaceholder(l.rocket) ? null : l.rocket,
    agency: isPlaceholder(l.agency) ? null : l.agency,
    launch_site: isPlaceholder(l.launch_site) ? null : l.launch_site,
  } as Launch;
}

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const launch = await load(params.id).catch(() => undefined);
  if (launch === null) notFound();
  if (!launch) return { title: "Launch — Orbica" };
  const rocketName = launch.rocket?.name ?? null;
  const title = getLaunchTitle(launch.mission_name, launch.name, rocketName);
  return {
    title: `${title} — Orbica`,
    description: `Mission details for ${title}${rocketName ? `, aboard ${rocketName}` : ""}. Outcome: ${outcomeLabel(launch.outcome)}.`,
    alternates: { canonical: `https://orbica.space/launches/${params.id}` },
  };
}

// ── small helpers ───────────────────────────────────────────────────────────

/** The first `n` sentences of a longer text. */
function lead(text: string | null | undefined, n = 2): string | null {
  if (!text) return null;
  const parts = text.replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]+(\s|$)/g);
  return parts ? parts.slice(0, n).join("").trim() : text.trim();
}

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

function agoText(when: Date): string {
  const days = Math.floor((Date.now() - when.getTime()) / 86_400_000);
  if (days < 1) return "Today";
  if (days < 60) return `${days} day${days === 1 ? "" : "s"} ago`;
  if (days < 730) return `${Math.round(days / 30.4)} months ago`;
  // calendar years, so the anniversary itself counts (days / 365.25 lands just short)
  const now = new Date();
  const beforeAnniversary =
    now.getUTCMonth() < when.getUTCMonth() || (now.getUTCMonth() === when.getUTCMonth() && now.getUTCDate() < when.getUTCDate());
  return `${now.getUTCFullYear() - when.getUTCFullYear() - (beforeAnniversary ? 1 : 0)} years ago`;
}

/** Eyebrow + heading for each part of the page. */
function Chapter({ id, kicker, title, aside, children }: { id: string; kicker: string; title: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mt-20 scroll-mt-28" aria-labelledby={`${id}-title`}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">{kicker}</p>
          <h2 id={`${id}-title`} className="mt-3 text-3xl font-light tracking-tight sm:text-4xl">{title}</h2>
        </div>
        {aside}
      </div>
      <div className="mt-8">{children}</div>
    </section>
  );
}

/** A labelled fact that is only rendered when it has a value. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  if (children == null || children === false || children === "") return null;
  return (
    <div>
      <dt className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">{label}</dt>
      <dd className="mt-1.5 text-ink">{children}</dd>
    </div>
  );
}

function BigFact({ label, value, unit }: { label: string; value: ReactNode; unit?: string }) {
  if (value == null || value === "") return null;
  return (
    <div className="border-t border-line pt-3">
      <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">{label}</div>
      <div className="mt-1 text-2xl font-light tabular-nums text-ink">
        {value}
        {unit && <span className="ml-1 font-mono text-xs uppercase tracking-[0.14em] text-ink-3">{unit}</span>}
      </div>
    </div>
  );
}

const linkCls = "text-ink underline decoration-line-strong underline-offset-4 transition-colors hover:text-accent hover:decoration-accent";

// ── page ────────────────────────────────────────────────────────────────────

export default async function LaunchDetailPage({ params }: { params: { id: string } }) {
  const launch = await load(params.id);
  if (!launch) notFound();

  const rocket = launch.rocket as Record<string, any> | null;
  const agency = launch.agency as Record<string, any> | null;
  const site = launch.launch_site as Record<string, any> | null;
  const payloads: any[] = Array.isArray(launch.payloads) ? launch.payloads : [];
  const timeline: FlightEvent[] = Array.isArray(launch.timeline) ? launch.timeline : [];
  const boosters: Record<string, any>[] = Array.isArray(launch.boosters) ? launch.boosters : [];
  const webcasts: { url: string; title?: string | null; publisher?: string | null; start?: string | null }[] = Array.isArray(launch.webcasts) ? launch.webcasts : [];
  const year = launch.launch_year as number | null;

  const title = getLaunchTitle(launch.mission_name, launch.name, rocket?.name);
  const isUnknown = !launch.mission_name || /^unknown|unknown payload/i.test(launch.mission_name);
  const key = outcomeKey(launch.outcome);
  const upcoming = key === "upcoming";
  const failed = key === "failure" || key === "partial_failure";
  const when = launch.launch_time ? new Date(launch.launch_time) : null;
  const dateText = when?.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) ?? null;
  const timeText = when ? `${when.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC` : null;
  const orbitText = launch.orbit_achieved || payloads.find((p) => p.orbit_type)?.orbit_type || null;

  const video = pickWebcast(webcasts, launch.launch_time, launch.video_url);
  const otherWebcasts = webcasts.filter((w) => youTubeId(w.url) !== video?.id);

  // One plain-English sentence from the record.
  const missionName = isUnknown ? "a classified payload" : launch.mission_name;
  // LL2 fills gaps with placeholders ("Unknown", "Unknown Launch Vehicle", "Unknown Pad"); treat them as missing.
  const known = (s: unknown): string | null => (typeof s === "string" && s.trim() && !/^unknown\b/i.test(s.trim()) ? s : null);
  const rocketKnown = known(rocket?.name);
  const siteKnown = known(site?.name);
  const provider = known(agency?.name) ?? "A launch provider";
  // A midnight-UTC NET is a placeholder date (year/month precision), not a real T-0.
  const midnight = when && when.getUTCHours() === 0 && when.getUTCMinutes() === 0 && when.getUTCSeconds() === 0;
  const yearOnly = midnight && when!.getUTCMonth() === 11 && when!.getUTCDate() === 31;
  const targetText = !dateText ? "" : yearOnly ? `, no earlier than ${when!.getUTCFullYear()}` : midnight ? `, targeting ${dateText}` : `, targeting ${dateText} at ${timeText}`;
  const onRocket = rocketKnown ? ` on ${article(rocketKnown)} ${rocketKnown}` : "";
  const fromSite = siteKnown ? ` from ${siteKnown}` : "";
  let story = upcoming
    ? `${provider} plans to launch ${missionName}${onRocket}${fromSite}${targetText}.${!rocketKnown && !siteKnown ? " The rocket and launch pad haven't been announced yet." : ""}`
    : `On ${dateText ?? "an unknown date"}${timeText ? ` at ${timeText}` : ""}, ${provider} launched ${missionName}${onRocket}${fromSite}.`;
  if (!upcoming) {
    if (failed) story += key === "partial_failure" ? " It only partly worked." : " It didn't make it.";
    else if (key === "success") {
      const sats = payloads.length === 1 ? "one satellite" : `${payloads.length} satellites`;
      story += payloads.length
        ? ` It worked, putting ${sats}${orbitText ? ` into ${orbitText}` : " in orbit"}.`
        : orbitText ? ` It worked, reaching ${orbitText}.` : " It worked.";
    }
  }

  const flights = rocket?.total_launches != null ? Number(rocket.total_launches) : null;
  const successRate = flights && rocket?.successful_launches != null ? Math.round((Number(rocket.successful_launches) / flights) * 100) : null;
  const heroImg: string | null = launch.image_url || rocket?.image_url || null;
  const padLat = launch.pad_lat as number | null;
  const padLng = launch.pad_lng as number | null;

  const chapters = [
    (video || timeline.length > 0) && { id: "flight", label: video ? "Watch" : "The flight" },
    failed && { id: "failure", label: "What went wrong" },
    rocket && { id: "rocket", label: "The rocket" },
    (agency || site) && { id: "who", label: "Who & where" },
    boosters.length > 0 && { id: "boosters", label: boosters.length > 1 ? "Boosters" : "Booster" },
    payloads.length > 0 && { id: "payloads", label: `Payloads · ${payloads.length}` },
  ].filter(Boolean) as { id: string; label: string }[];

  const statusDot = upcoming ? "bg-accent" : failed ? "bg-danger" : key === "success" ? "bg-success" : "bg-ink-4";

  return (
    <div>
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          ...(year ? [{ name: `${year}`, path: `/timeline/${year}` }] : [{ name: "Timeline", path: "/timeline" }]),
          { name: title, path: `/launches/${params.id}` },
        ])}
      />

      <Link href={year ? `/timeline/${year}` : "/timeline"} className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3 hover:text-ink">
        ← {year ?? "Timeline"}
      </Link>

      {/* ── Hero: the story in one sentence ───────────────────────────── */}
      <header className="relative isolate mt-6 overflow-hidden border border-line">
        {heroImg ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={heroImg} alt="" fetchPriority="high" className="absolute inset-0 -z-20 h-full w-full object-cover opacity-40" />
        ) : (
          <div aria-hidden className="absolute inset-0 -z-20 bg-[radial-gradient(ellipse_55%_80%_at_85%_100%,rgb(255_104_91/0.16),transparent_70%),radial-gradient(ellipse_50%_60%_at_15%_0%,rgb(140_184_216/0.12),transparent_70%)]" />
        )}
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-void via-void/90 to-void/40 max-md:bg-gradient-to-t max-md:via-void/85" />

        <div className="grid gap-10 p-6 sm:p-10 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:p-14">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-2">
              <span className="relative flex h-2 w-2">
                {upcoming && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent/70" />}
                <span className={`relative inline-flex h-2 w-2 rounded-full ${statusDot}`} />
              </span>
              <span className={failed ? "text-danger" : key === "success" ? "text-success" : upcoming ? "text-accent" : ""}>{outcomeLabel(launch.outcome)}</span>
              {dateText && <span className="text-ink-4">· {dateText}</span>}
            </p>

            <div className="mt-5 flex items-center gap-5">
              {launch.mission_patch_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={launch.mission_patch_url} alt={`${title} mission patch`} className="rise h-20 w-20 shrink-0 object-contain drop-shadow-[0_0_18px_rgb(255_104_91/0.25)] sm:h-28 sm:w-28" />
              )}
              <h1 className="rise text-title font-light tracking-tight">{title}</h1>
            </div>

            <p className="rise mt-6 max-w-3xl text-lg font-light leading-relaxed text-ink-2 sm:text-xl" style={{ ["--i" as string]: 1 }}>
              {story}
            </p>
            {launch.mission_description && (
              <p className="rise mt-4 max-w-3xl leading-relaxed text-ink-3" style={{ ["--i" as string]: 2 }}>{launch.mission_description}</p>
            )}

            <dl className="rise mt-8 grid grid-cols-2 gap-x-8 gap-y-5 text-sm sm:flex sm:flex-wrap" style={{ ["--i" as string]: 3 }}>
              <Fact label="Rocket">{rocket?.name && (rocket.slug ? <Link href={`/rockets/${rocket.slug}`} className={linkCls}>{rocket.name}</Link> : rocket.name)}</Fact>
              <Fact label="Provider">
                {agency?.name && (
                  <span className="inline-flex items-center gap-2">
                    {agency.country_code && <Flag code={agency.country_code} className="h-3 w-4 rounded-[2px]" />}
                    {agency.slug ? <Link href={`/agencies/${agency.slug}`} className={linkCls}>{agency.name}</Link> : agency.name}
                  </span>
                )}
              </Fact>
              <Fact label="Launch pad">{site?.name}</Fact>
              <Fact label="Orbit">{orbitText}</Fact>
              <Fact label="Lift-off">{timeText}</Fact>
              {upcoming && <Fact label="Weather">{launch.weather_probability != null && `${launch.weather_probability}% go`}</Fact>}
            </dl>

            {(video || launch.video_url || launch.article_url) && (
              <div className="rise mt-8 flex flex-wrap gap-3" style={{ ["--i" as string]: 4 }}>
                {video ? (
                  <a href="#flight" className="btn btn-primary">▶ Watch the launch</a>
                ) : launch.video_url ? (
                  <a href={launch.video_url} target="_blank" rel="noopener noreferrer" className="btn btn-primary">▶ Watch ↗</a>
                ) : null}
                {launch.article_url && (
                  <a href={launch.article_url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">Read the article ↗</a>
                )}
              </div>
            )}
          </div>

          {/* time since / until lift-off */}
          {when && (
            <div className="lg:text-right">
              {upcoming ? (
                <>
                  <Countdown target={launch.launch_time} variant="hero" />
                  <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">to lift-off</p>
                </>
              ) : (
                <>
                  <p className="font-mono text-4xl font-light text-accent sm:text-5xl">{agoText(when)}</p>
                  <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">{year}</p>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      {/* where the facts come from, and how the schedule has moved */}
      <LaunchHistory id={launch.id} upcoming={upcoming} />

      {/* chapter links: only the parts this launch has */}
      {chapters.length > 1 && (
        <nav aria-label="On this page" className="mt-6 flex flex-wrap gap-2">
          {chapters.map((c) => (
            <a key={c.id} href={`#${c.id}`} className="border border-line px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-3 transition-colors hover:border-accent/60 hover:text-ink">
              {c.label}
            </a>
          ))}
        </nav>
      )}

      {/* ── Watch / the flight ────────────────────────────────────────── */}
      {video ? (
        <Chapter
          id="flight"
          kicker={upcoming ? "Webcast" : "Watch the launch"}
          title={video.liftoffS != null && timeline.length ? "Tap any moment to jump to it" : "The webcast"}
        >
          <LaunchPlayer videoId={video.id} title={video.title ?? `${title} webcast`} liftoffS={video.liftoffS} events={timeline} />
          {otherWebcasts.length > 0 && (
            <details className="group mt-4">
              <summary className="cursor-pointer list-none font-mono text-[10px] uppercase tracking-[0.2em] text-ink-4 hover:text-ink-2">
                <span className="inline-block transition-transform group-open:rotate-90">›</span> {otherWebcasts.length} more webcast{otherWebcasts.length > 1 ? "s" : ""}
              </summary>
              <ul className="mt-3 divide-y divide-line border-y border-line">
                {otherWebcasts.map((w) => (
                  <li key={w.url}>
                    <a href={w.url} target="_blank" rel="noopener noreferrer" className="group/w flex items-center justify-between gap-4 py-3">
                      <span className="min-w-0 truncate text-sm text-ink-2 group-hover/w:text-accent">{w.title || w.url}</span>
                      <span aria-hidden className="text-ink-4 group-hover/w:text-accent">↗</span>
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Chapter>
      ) : timeline.length > 0 ? (
        <Chapter id="flight" kicker={upcoming ? "The plan" : "The flight"} title={upcoming ? "What will happen, step by step" : "What happened, step by step"}>
          <div className="border border-line bg-surface/50 p-5 sm:p-6">
            <FlightTimeline events={timeline} />
          </div>
        </Chapter>
      ) : null}

      {failed && (
        <Chapter id="failure" kicker="What went wrong" title={key === "partial_failure" ? "A partial failure" : "The flight failed"}>
          <p className="max-w-3xl border-l-2 border-danger/70 pl-5 text-lg font-light leading-relaxed text-ink-2">
            {launch.failure_reason || "No failure details were published for this flight."}
          </p>
        </Chapter>
      )}

      {/* ── The rocket ────────────────────────────────────────────────── */}
      {rocket && (
        <Chapter
          id="rocket"
          kicker="The rocket"
          title={rocket.name}
          aside={rocket.slug && <Link href={`/rockets/${rocket.slug}`} className="btn btn-secondary">Everything about {rocket.name} →</Link>}
        >
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
            <RocketVisual
              spec={{ name: rocket.name, height_m: rocket.height_m, diameter_m: rocket.diameter_m, stages: rocket.stages, thrust_kn: rocket.thrust_kn, reusable: rocket.reusable }}
              imageUrl={rocket.image_url}
              realEvents={timeline}
            />
            <div>
              {lead(rocket.description, 3) && <p className="text-lg font-light leading-relaxed text-ink-2">{lead(rocket.description, 3)}</p>}
              <div className="mt-8 grid grid-cols-2 gap-x-8 gap-y-6">
                <BigFact label="Height" value={rocket.height_m && Number(rocket.height_m)} unit="m" />
                <BigFact label="Stages" value={rocket.stages} />
                <BigFact label="To low orbit" value={rocket.payload_leo_kg && Number(rocket.payload_leo_kg).toLocaleString()} unit="kg" />
                <BigFact label="Thrust at lift-off" value={rocket.thrust_kn && Number(rocket.thrust_kn).toLocaleString()} unit="kN" />
                <BigFact label="Flights" value={flights ? flights.toLocaleString() : null} unit={successRate != null ? `${successRate}% success` : undefined} />
                <BigFact label="Reusable" value={rocket.reusable == null ? null : rocket.reusable ? "Yes" : "No"} />
              </div>
            </div>
          </div>
        </Chapter>
      )}

      {/* ── Who & where ───────────────────────────────────────────────── */}
      {(agency || site) && (
        <Chapter id="who" kicker="Who & where" title={[agency?.name, site?.name].filter(Boolean).join(" · ")}>
          <div className="grid gap-4 md:grid-cols-2">
            {agency && (
              <div className="flex flex-col border border-line bg-surface/50 p-6">
                <div className="flex items-start justify-between gap-4">
                  <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent">Launch provider</p>
                  {agency.logo_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={agency.logo_url} alt="" loading="lazy" className="h-9 w-auto max-w-[140px] object-contain opacity-90" />
                  )}
                </div>
                <h3 className="mt-3 text-2xl font-light text-ink">{agency.name}</h3>
                {lead(agency.description, 2) && <p className="mt-3 leading-relaxed text-ink-3">{lead(agency.description, 2)}</p>}
                <dl className="mt-6 grid grid-cols-2 gap-5 text-sm sm:grid-cols-3">
                  <Fact label="Country">
                    {agency.country_code && (
                      <span className="inline-flex items-center gap-2"><Flag code={agency.country_code} className="h-3 w-4 rounded-[2px]" />{agency.country_code}</span>
                    )}
                  </Fact>
                  <Fact label="Founded">{agency.founding_year}</Fact>
                  <Fact label="Launches">{agency.total_launches && Number(agency.total_launches).toLocaleString()}</Fact>
                </dl>
                {agency.slug && (
                  <Link href={`/agencies/${agency.slug}`} className="mt-auto pt-6 font-mono text-[11px] uppercase tracking-[0.2em] text-ink-4 transition-colors hover:text-accent">
                    All their launches →
                  </Link>
                )}
              </div>
            )}
            {site && (
              <div className="flex flex-col border border-line bg-surface/50 p-6">
                <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent">Launch pad</p>
                <h3 className="mt-3 text-2xl font-light text-ink">{site.name}</h3>
                {lead(site.description, 2) && <p className="mt-3 leading-relaxed text-ink-3">{lead(site.description, 2)}</p>}
                {padLat != null && padLng != null && (
                  <>
                    <p className="mt-6 font-mono text-sm tabular-nums text-ink-2">
                      {Math.abs(padLat).toFixed(3)}° {padLat >= 0 ? "N" : "S"} · {Math.abs(padLng).toFixed(3)}° {padLng >= 0 ? "E" : "W"}
                    </p>
                    <a
                      href={`https://www.openstreetmap.org/?mlat=${padLat}&mlon=${padLng}#map=15/${padLat}/${padLng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-auto pt-6 font-mono text-[11px] uppercase tracking-[0.2em] text-ink-4 transition-colors hover:text-accent"
                    >
                      See it on a map ↗
                    </a>
                  </>
                )}
              </div>
            )}
          </div>
        </Chapter>
      )}

      {/* ── Boosters ──────────────────────────────────────────────────── */}
      {boosters.length > 0 && (
        <Chapter id="boosters" kicker="Coming back" title={boosters.length > 1 ? "The boosters" : "The booster"}>
          <div className={`grid gap-4 ${boosters.length > 1 ? "md:grid-cols-2 xl:grid-cols-3" : "max-w-2xl"}`}>
            {boosters.map((b) => {
              const landed = b.landing_attempt && b.landing_success;
              const lost = b.landing_attempt && b.landing_success === false;
              const name = b.serial ?? "The booster";
              const fate = landed
                ? `landed${b.landing_type_name ? ` on ${article(b.landing_type_name).toLowerCase()} ${b.landing_type_name.toLowerCase()}` : ""}`
                : lost
                  ? "tried to land, and was lost"
                  : b.landing_attempt === false
                    ? "was not recovered"
                    : null;
              const sentence = [
                b.booster_flight != null ? `${name} flew for the ${ordinal(b.booster_flight)} time` : name,
                b.reused && b.turnaround_days != null ? ` — ${b.turnaround_days} days after its previous flight —` : "",
                fate ? ` and ${fate}.` : ".",
              ].join("");
              return (
                <div key={b.seq} className="flex flex-col border border-line bg-surface/50 p-6">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">{b.stage_type ?? "Booster"}</p>
                      <p className="mt-1 text-3xl font-light">{b.serial ?? "Unknown"}</p>
                    </div>
                    <span className={`border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.16em] ${landed ? "border-success/40 text-success" : lost ? "border-danger/40 text-danger" : "border-line-strong text-ink-3"}`}>
                      {landed ? "Landed" : lost ? "Lost" : b.landing_attempt === false ? "Expended" : "No data"}
                    </span>
                  </div>
                  <p className="mt-4 leading-relaxed text-ink-2">{sentence}</p>
                  {b.booster_total_flights > 1 && (
                    <div className="mt-5" aria-label={`Flight ${b.booster_flight} of ${b.booster_total_flights} so far`}>
                      <div className="flex gap-1">
                        {Array.from({ length: Math.min(b.booster_total_flights, 40) }, (_, i) => (
                          <span key={i} className={`h-1.5 flex-1 ${i + 1 === b.booster_flight ? "bg-accent" : i + 1 < b.booster_flight ? "bg-ink-4" : "bg-line-strong"}`} />
                        ))}
                      </div>
                      <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-4">
                        Flight {b.booster_flight} of {b.booster_total_flights} so far
                      </p>
                    </div>
                  )}
                  {b.landing_description && <p className="mt-4 text-sm leading-relaxed text-ink-3">{b.landing_description}</p>}
                </div>
              );
            })}
          </div>
        </Chapter>
      )}

      {/* ── Payloads: connects to the satellites ──────────────────────── */}
      {payloads.length > 0 && (
        <Chapter id="payloads" kicker="What it carried" title={payloads.length === 1 ? "One satellite" : `${payloads.length} satellites`}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {payloads.map((s) => (
              <Link key={s.id} href={`/satellites/${s.slug ?? s.id}`} className="group flex items-center justify-between gap-3 border border-line bg-surface/50 p-4 transition-colors hover:border-accent/50 hover:bg-surface">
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
        </Chapter>
      )}
    </div>
  );
}

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? "an" : "a";
}
