export const runtime = "edge";

import Link from "next/link";
import type { Metadata } from "next";
import { getLaunchTitle } from "@/lib/api";
import { rpcSafe } from "@/lib/db";
import { Countdown } from "@/components/Countdown";
import { Flag } from "@/components/Flag";
import { movedText } from "@/components/launches/LaunchHistory";

export const metadata: Metadata = {
  title: "Upcoming Launches — Live Countdowns — Orbica",
  description: "Every scheduled orbital launch worldwide with live countdowns, vehicles, operators and launch sites.",
};

interface Upcoming {
  id: string;
  name: string;
  mission_name: string | null;
  launch_time: string;
  mission_type: string | null;
  mission_description: string | null;
  mission_patch_url: string | null;
  image_url: string | null;
  weather_probability: number | null;
  has_webcast: boolean;
  pad_lat: number | null;
  pad_lng: number | null;
  rocket_name: string | null;
  rocket_slug: string | null;
  agency_name: string | null;
  agency_slug: string | null;
  agency_logo: string | null;
  site_id: string | null;
  site_name: string | null;
  country_code: string | null;
}

const DAY = 86_400_000;
const utc = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-GB", { timeZone: "UTC", ...opts });
const linkCls = "underline decoration-line-strong underline-offset-4 hover:text-accent";

// The launch manifest: the next launch as a full-photo spotlight with its
// countdown, then every scheduled flight grouped by when it happens, each
// with its photo or patch, weather and webcast, linked to rocket, provider
// and pad. Server-rendered (indexable); countdowns tick on one shared clock.
export default async function UpcomingPage() {
  const [items, moves] = await Promise.all([
    rpcSafe<Upcoming[] | null>("api_upcoming_manifest", { p1: 60 }, null, 120),
    rpcSafe<Record<string, { previous_time: string; moved_minutes: number; at: string }>>("api_recent_launch_moves", { p1: 72 }, {}, 300),
  ]);
  const [next, ...rest] = items ?? [];
  const now = Date.now();
  const d0 = new Date(now);
  const startOfToday = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate());
  const at = (l: Upcoming) => Date.parse(l.launch_time);
  const groups: { title: string; items: Upcoming[] }[] = [
    { title: "Today (UTC)", items: rest.filter((l) => at(l) < startOfToday + DAY) },
    { title: "Tomorrow", items: rest.filter((l) => at(l) >= startOfToday + DAY && at(l) < startOfToday + 2 * DAY) },
    { title: "This week", items: rest.filter((l) => at(l) >= startOfToday + 2 * DAY && at(l) < startOfToday + 7 * DAY) },
    { title: "Later", items: rest.filter((l) => at(l) >= startOfToday + 7 * DAY) },
  ].filter((g) => g.items.length);
  const week = (items ?? []).filter((l) => at(l) < now + 7 * DAY).length;

  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">Launch manifest · times in UTC</p>
      <h1 className="mt-3 max-w-4xl text-[clamp(2rem,1.2rem+3vw,3.75rem)] font-light leading-[1.05] tracking-tight">
        {items?.length ? (
          <>
            <span className="text-accent">{week}</span> rocket{week === 1 ? " is" : "s are"} set to launch in the next 7 days.
          </>
        ) : (
          "Upcoming launches"
        )}
      </h1>
      <p className="mt-4 max-w-2xl text-lg font-light leading-relaxed text-ink-2">Schedules slip often, so every countdown follows the latest published date.</p>

      {items === null ? (
        <p className="mt-10 border border-line p-10 text-center text-sm text-ink-3">The launch schedule is unavailable right now — please try again shortly.</p>
      ) : !next ? (
        <p className="mt-10 border border-line p-10 text-center text-sm text-ink-3">No launches are scheduled right now.</p>
      ) : (
        <>
          {/* ── Spotlight: the next launch ── */}
          <section className="relative isolate mt-10 flex min-h-[460px] flex-col justify-end overflow-hidden border border-line" aria-labelledby="next-title">
            {next.image_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={next.image_url} alt="" fetchPriority="high" className="absolute inset-0 -z-20 h-full w-full object-cover opacity-55" />
            )}
            <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-void via-void/80 to-void/10" />
            {next.mission_patch_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={next.mission_patch_url} alt={`${next.mission_name ?? next.name} patch`} className="absolute right-6 top-6 h-20 w-20 object-contain drop-shadow-[0_0_18px_rgb(124_196_255/0.3)] sm:h-28 sm:w-28" />
            )}
            <div className="grid gap-8 p-6 sm:p-10 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:p-12">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.24em] text-accent">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent/70" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
                  </span>
                  Next launch · {utc(next.launch_time, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} UTC
                  {moves[next.id] && <span> · moved {movedText(moves[next.id].moved_minutes)}</span>}
                </p>
                <h2 id="next-title" className="mt-3 text-[clamp(1.8rem,1.2rem+2.4vw,3.2rem)] font-light leading-[1.05] tracking-tight">
                  <Link href={`/launches/${next.id}`} className="hover:text-accent">
                    {getLaunchTitle(next.mission_name, next.name, next.rocket_name)}
                  </Link>
                </h2>
                {next.mission_description && <p className="mt-4 line-clamp-3 max-w-2xl leading-relaxed text-ink-2">{next.mission_description}</p>}
                <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-4 text-sm">
                  {next.rocket_name && (
                    <div>
                      <dt className="font-mono text-[9px] uppercase tracking-[0.22em] text-ink-4">Rocket</dt>
                      <dd className="mt-1 text-ink">{next.rocket_slug ? <Link href={`/rockets/${next.rocket_slug}`} className={linkCls}>{next.rocket_name}</Link> : next.rocket_name}</dd>
                    </div>
                  )}
                  {next.agency_name && (
                    <div>
                      <dt className="font-mono text-[9px] uppercase tracking-[0.22em] text-ink-4">Provider</dt>
                      <dd className="mt-1 text-ink">{next.agency_slug ? <Link href={`/agencies/${next.agency_slug}`} className={linkCls}>{next.agency_name}</Link> : next.agency_name}</dd>
                    </div>
                  )}
                  {next.site_name && (
                    <div>
                      <dt className="font-mono text-[9px] uppercase tracking-[0.22em] text-ink-4">Pad</dt>
                      <dd className="mt-1 text-ink">{next.site_id ? <Link href={`/launch-sites/${next.site_id}`} className={linkCls}>{next.site_name}</Link> : next.site_name}</dd>
                    </div>
                  )}
                  {next.weather_probability != null && (
                    <div>
                      <dt className="font-mono text-[9px] uppercase tracking-[0.22em] text-ink-4">Weather</dt>
                      <dd className="mt-1 text-ink">{next.weather_probability}% go</dd>
                    </div>
                  )}
                </dl>
              </div>
              <div className="flex flex-col gap-4 lg:items-end">
                <Countdown target={next.launch_time} variant="hero" />
                <div className="flex flex-wrap gap-2">
                  <Link href={`/launches/${next.id}`} className="btn btn-primary">
                    {next.has_webcast ? "▶ Webcast & details" : "Mission details →"}
                  </Link>
                  {next.pad_lat != null && next.pad_lng != null && (
                    <Link href={`/sky?lat=${next.pad_lat.toFixed(4)}&lng=${next.pad_lng.toFixed(4)}&n=${encodeURIComponent(next.site_name ?? "Launch pad")}`} className="btn btn-secondary">
                      Sky over the pad
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* ── The manifest, by when ── */}
          {groups.map((g) => (
            <section key={g.title} className="mt-14" aria-label={g.title}>
              <h2 className="flex items-baseline justify-between border-b border-line pb-3">
                <span className="text-2xl font-light text-ink">{g.title}</span>
                <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-4">
                  {g.items.length} launch{g.items.length === 1 ? "" : "es"}
                </span>
              </h2>
              <ul className="mt-4 grid gap-3 md:grid-cols-2">
                {g.items.map((l) => (
                  <li key={l.id}>
                    <article className="group flex h-full overflow-hidden border border-line bg-surface/40 transition-colors hover:border-accent/50">
                      <Link href={`/launches/${l.id}`} className="relative block w-32 shrink-0 overflow-hidden bg-surface sm:w-40" aria-label={getLaunchTitle(l.mission_name, l.name, l.rocket_name)}>
                        {l.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={l.image_url} alt="" loading="lazy" className="h-full w-full object-cover opacity-80 transition-[opacity,transform] duration-500 group-hover:scale-[1.05] group-hover:opacity-100" />
                        ) : (
                          <span className="block h-full w-full bg-[radial-gradient(circle_at_50%_40%,rgb(124_196_255/0.12),transparent_70%)]" />
                        )}
                        {l.mission_patch_url && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={l.mission_patch_url} alt="" loading="lazy" className="absolute bottom-2 left-2 h-10 w-10 object-contain drop-shadow-[0_2px_6px_rgb(0_0_0/0.8)]" />
                        )}
                      </Link>
                      <div className="flex min-w-0 flex-1 flex-col justify-between p-4">
                        <div>
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">{utc(l.launch_time, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                            <Countdown target={l.launch_time} />
                          </div>
                          <Link href={`/launches/${l.id}`} className="mt-1.5 block truncate text-lg font-light text-ink transition-colors hover:text-accent">
                            {getLaunchTitle(l.mission_name, l.name, l.rocket_name)}
                          </Link>
                          <p className="mt-1 truncate text-xs text-ink-3">
                            {l.rocket_slug ? (
                              <Link href={`/rockets/${l.rocket_slug}`} className="hover:text-accent">
                                {l.rocket_name}
                              </Link>
                            ) : (
                              l.rocket_name
                            )}
                            {l.agency_name && " · "}
                            {l.agency_slug ? (
                              <Link href={`/agencies/${l.agency_slug}`} className="hover:text-accent">
                                {l.agency_name}
                              </Link>
                            ) : (
                              l.agency_name
                            )}
                          </p>
                          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-xs text-ink-4">
                            {l.country_code && <Flag code={l.country_code} className="h-2.5 w-3.5 shrink-0 rounded-[1px]" />}
                            {l.site_id ? (
                              <Link href={`/launch-sites/${l.site_id}`} className="truncate hover:text-accent">
                                {l.site_name}
                              </Link>
                            ) : (
                              l.site_name
                            )}
                          </p>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[9px] uppercase tracking-[0.14em]">
                          {l.mission_type && <span className="border border-line px-1.5 py-0.5 text-ink-3">{l.mission_type}</span>}
                          {moves[l.id] && (
                            <span className="border border-accent/60 bg-accent/10 px-1.5 py-0.5 text-accent" title={`Was ${new Date(moves[l.id].previous_time).toUTCString()}`}>
                              Moved {movedText(moves[l.id].moved_minutes)}
                            </span>
                          )}
                          {l.weather_probability != null && <span className="border border-line px-1.5 py-0.5 text-ink-3">{l.weather_probability}% weather go</span>}
                          {l.has_webcast && <span className="border border-accent/50 px-1.5 py-0.5 text-accent">▶ Webcast</span>}
                        </div>
                      </div>
                    </article>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
