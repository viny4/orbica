"use client";

// The homepage's first screen: one live globe and one question — "what's over
// me?" — instead of a wall of numbers. Tap the button (or anywhere on the
// Earth) and the answer is a single sentence: how many satellites are above
// that horizon right now, and when a crewed station next crosses its sky
// bright enough to see by eye. Below it, three "right now" stories; hovering
// one flies the globe to where it's happening.

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { HomeBriefing } from "@/lib/api";
import { LOCATION_NOTE, reportLocation } from "@/hooks/useAnalytics";
import { lazyClient } from "@/lib/lazyClient";
import { loadCatalog } from "@/lib/localTracker";
import { compass, elevationDeg, findPasses, subPoint, type Pass } from "@/lib/sky/passes";
import { centralAngleDeg } from "@/lib/sky/sun";
import { webglAvailable } from "@/components/three/WebGLGuard";
import { Countdown } from "@/components/Countdown";
import type { GeoPoint } from "./HomeGlobe";

const HomeGlobe = lazyClient(() => import("./HomeGlobe"));

const STATIONS = [25544, 48274];
const fmt = (n: number) => n.toLocaleString("en-US");

type Picked = { lat: number; lng: number; name: string; mine: boolean };
type Answer =
  | { state: "working" }
  | { state: "done"; above: number; pass: Pass | null }
  | { state: "error" };

/** Local date/time, rendered only after mount (server and visitor time zones differ). */
function When({ t, opts }: { t: string | number; opts?: Intl.DateTimeFormatOptions }) {
  const [s, setS] = useState<string | null>(null);
  useEffect(() => {
    setS(new Date(t).toLocaleString(undefined, opts ?? { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
  }, [t, opts]);
  return <span suppressHydrationWarning>{s ?? "…"}</span>;
}

async function whatsOver(p: Picked): Promise<{ above: number; pass: Pass | null }> {
  const entries = await loadCatalog();
  const now = Date.now();
  let above = 0;
  const recs = new Map<number, (typeof entries)[number]["rec"]>();
  for (const e of entries) {
    if (STATIONS.includes(e.norad)) recs.set(e.norad, e.rec);
    const s = subPoint(e.rec, now);
    if (!s) continue;
    if (elevationDeg(centralAngleDeg(p.lat, p.lng, s.lat, s.lng), s.altKm) > 0) above++;
  }
  const pass =
    findPasses(recs, { lat: p.lat, lng: p.lng, name: p.name }, now, now + 3 * 86_400_000, STATIONS)
      .filter((x) => x.nakedEye && x.t > now)
      .sort((a, b) => a.t - b.t)[0] ?? null;
  return { above, pass };
}

async function whereIs(norad: number | null): Promise<GeoPoint | null> {
  if (!norad) return null;
  const e = (await loadCatalog()).find((x) => x.norad === norad);
  const s = e && subPoint(e.rec, Date.now());
  return s ? { lat: s.lat, lng: s.lng, altKm: s.altKm } : null;
}

function PassSentence({ pass, mine }: { pass: Pass; mine: boolean }) {
  const name = pass.sat.name === "ISS" ? "the International Space Station" : `China's ${pass.sat.name} station`;
  return (
    <>
      {" "}Look up at <strong className="font-medium text-ink"><When t={pass.t} opts={{ weekday: "long", hour: "2-digit", minute: "2-digit" }} /></strong>:{" "}
      {name} crosses {mine ? "your" : "that"} sky, {Math.round(pass.elevationDeg)}° high in the {compass(pass.azimuthDeg)} — bright enough to see with your own eyes.
    </>
  );
}

export function HomeExperience({ briefing }: { briefing: HomeBriefing | null }) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [focus, setFocus] = useState<GeoPoint | null>(null);
  const [live, setLive] = useState<number | null>(null);
  const [globe, setGlobe] = useState<"wait" | "on" | "off">("wait");
  const [interactive, setInteractive] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState(false);
  const hoverSeq = useRef(0);

  useEffect(() => {
    setGlobe(webglAvailable() ? "on" : "off");
    // Phones: the globe is scenery (one-finger drags must scroll the page);
    // the button is how you ask. Desktop: drag it, tap it.
    const mq = window.matchMedia("(min-width: 768px) and (pointer: fine)");
    const sync = () => setInteractive(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const ask = useCallback((p: Picked) => {
    setPicked(p);
    setFocus(null);
    setAnswer({ state: "working" });
    // let the "working" state paint before ~20 ms of orbit maths
    setTimeout(() => {
      whatsOver(p)
        .then((r) => setAnswer({ state: "done", ...r }))
        .catch(() => setAnswer({ state: "error" }));
    }, 30);
  }, []);

  const locate = () => {
    if (!navigator.geolocation) return setGeoError(true);
    setLocating(true);
    setGeoError(false);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        reportLocation(pos.coords.latitude, pos.coords.longitude);
        ask({ lat: pos.coords.latitude, lng: pos.coords.longitude, name: "My location", mine: true });
      },
      () => {
        setLocating(false);
        setGeoError(true);
      },
      { maximumAge: 600_000, timeout: 10_000 },
    );
  };

  const point = (target: GeoPoint | Promise<GeoPoint | null> | null) => {
    const seq = ++hoverSeq.current;
    Promise.resolve(target).then((g) => seq === hoverSeq.current && setFocus(g));
  };
  const unpoint = () => point(null);

  const count = briefing?.live_objects ?? live;
  const skyHref = picked ? `/sky?lat=${picked.lat.toFixed(3)}&lng=${picked.lng.toFixed(3)}&n=${encodeURIComponent(picked.name)}` : "/sky";
  const nl = briefing?.next_launch;
  const cj = briefing?.conjunction;
  const re = briefing?.reentry;

  return (
    <>
      {/* ───────────── HERO: the globe and one question ───────────── */}
      <section className="relative isolate h-[100svh] min-h-[620px] w-full overflow-hidden" aria-labelledby="hero-title">
        <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_60%_55%_at_68%_52%,rgb(140_184_216/0.12),transparent_70%)]" />
        <div className="absolute inset-0 max-md:top-[30%] md:left-[22%]">
          {globe === "on" && (
            <HomeGlobe
              place={picked}
              focus={focus}
              interactive={interactive}
              onPick={(p) => ask({ ...p, name: `${p.lat.toFixed(1)}°, ${p.lng.toFixed(1)}°`, mine: false })}
              onCount={setLive}
            />
          )}
          {globe === "off" && (
            <div aria-hidden className="absolute left-1/2 top-1/2 aspect-square w-[min(80vw,620px)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle_at_35%_35%,#2c5878,#0b1119_60%,#05080d)] shadow-[0_0_120px_rgb(140_184_216/0.25)]" />
          )}
        </div>
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-r from-void via-void/50 to-transparent max-md:bg-gradient-to-b max-md:from-void max-md:via-void/60" />
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-void to-transparent" />

        <div className="shell pointer-events-none relative z-10 flex h-full flex-col justify-start pt-28 md:justify-center md:pt-0">
          <div className="pointer-events-auto max-w-xl">
            <p className="eyebrow">
              <span className="mr-2 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent align-middle" aria-hidden />
              Live · {live ? `${fmt(live)} objects moving on this globe` : "tracking every object in orbit"}
            </p>
            <h1 id="hero-title" className="mt-5 text-[clamp(2.1rem,1.2rem+3.6vw,4.4rem)] font-light leading-[1.02] tracking-tight">
              {count ? <span className="text-accent">{fmt(count)}</span> : "Thousands of"} satellites are above Earth right now.
            </h1>

            <div className="mt-8 min-h-[7.5rem]" aria-live="polite">
              {!picked && (
                <>
                  <button type="button" onClick={locate} disabled={locating} className="btn btn-primary">
                    <span aria-hidden>⌖</span> {locating ? "Finding you…" : "Show what's over me"}
                  </button>
                  <p className="mt-4 text-sm text-ink-3">
                    {geoError
                      ? interactive
                        ? "Location is off — tap any place on the globe instead."
                        : "Location is off. Turn it on to see your sky, or open Your sky to search a place."
                      : interactive
                        ? "Or tap anywhere on the globe."
                        : LOCATION_NOTE}
                  </p>
                </>
              )}
              {picked && answer?.state === "working" && <p className="text-lg text-ink-2">Working out the sky over {picked.mine ? "you" : picked.name}…</p>}
              {picked && answer?.state === "error" && <p className="text-lg text-ink-2">Couldn&apos;t load the satellite catalogue just now. Try again in a moment.</p>}
              {picked && answer?.state === "done" && (
                <div className="rise" style={{ ["--i" as string]: 0 }}>
                  <p className="text-lg font-light leading-relaxed text-ink-2 sm:text-xl">
                    <strong className="font-medium text-ink">{fmt(answer.above)}</strong> of them are above {picked.mine ? "your" : "that"} horizon at this moment.
                    {answer.pass ? <PassSentence pass={answer.pass} mine={picked.mine} /> : " No space station is bright enough to spot from there in the next three days."}
                  </p>
                  <div className="mt-5 flex flex-wrap items-center gap-3">
                    <Link href={skyHref} className="btn btn-primary">
                      See {picked.mine ? "your" : "this"} whole sky →
                    </Link>
                    <button type="button" className="btn btn-secondary" onClick={() => { setPicked(null); setAnswer(null); }}>
                      Pick another place
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <a href="#now" className="absolute bottom-6 left-1/2 z-10 hidden -translate-x-1/2 flex-col items-center gap-3 font-mono text-[9px] uppercase tracking-[0.35em] text-ink-4 transition-colors hover:text-ink-2 md:flex">
          Right now
          <span aria-hidden className="h-10 w-px bg-gradient-to-b from-ink-4 to-transparent" />
        </a>
      </section>

      {/* ───────────── RIGHT NOW: three stories ───────────── */}
      {(nl || cj || re) && (
        <section id="now" className="shell scroll-mt-20 py-16 sm:py-20" aria-label="Right now">
          <p className="eyebrow">Right now</p>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {nl && (
              <StoryCard
                href={`/launches/${nl.id}`}
                kicker="Next launch"
                onEnter={() => nl.pad_lat != null && nl.pad_lng != null && point({ lat: nl.pad_lat, lng: nl.pad_lng })}
                onLeave={unpoint}
                image={nl.mission_patch_url}
              >
                <h3 className="text-xl font-light leading-snug text-ink">{nl.mission_name || nl.name}</h3>
                <p className="mt-2 text-sm text-ink-3">
                  {[nl.rocket_name, nl.agency_name].filter(Boolean).join(" · ")}
                  {nl.pad_name && <> from {nl.pad_name}</>}
                </p>
                <div className="mt-5 flex items-end justify-between gap-3">
                  <Countdown target={nl.launch_time} />
                  {nl.weather_probability != null && <span className="font-mono text-[11px] text-ink-4">{nl.weather_probability}% go weather</span>}
                </div>
              </StoryCard>
            )}
            {cj && (
              <StoryCard href="/intel" kicker="Closest approach" onEnter={() => point(whereIs(cj.norad_a))} onLeave={unpoint}>
                <h3 className="text-xl font-light leading-snug text-ink">
                  {cj.sat_a_name} and {cj.sat_b_name} will pass{" "}
                  <span className="text-accent">{cj.miss_km < 1 ? `${Math.round(cj.miss_km * 1000)} m` : `${cj.miss_km.toFixed(1)} km`}</span> apart.
                </h3>
                <p className="mt-2 text-sm text-ink-3">
                  At {cj.rel_speed_kms.toFixed(1)} km/s relative speed — <When t={cj.tca} />.
                </p>
              </StoryCard>
            )}
            {re && (
              <StoryCard href={re.slug ? `/satellites/${re.slug}` : "/intel"} kicker="Falling back to Earth" onEnter={() => point(whereIs(re.norad_id))} onLeave={unpoint}>
                <h3 className="text-xl font-light leading-snug text-ink">
                  {re.name} is coming down{re.est_days != null && <> in about <span className="text-accent">{re.est_days < 1 ? "a day" : `${Math.round(re.est_days)} days`}</span></>}.
                </h3>
                <p className="mt-2 text-sm text-ink-3">Its lowest point is already {Math.round(re.perigee_km)} km up — the air there is dragging it down and it will burn up on the way.</p>
              </StoryCard>
            )}
          </div>
          {interactive && globe === "on" && <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-4">Hover a story to find it on the globe above</p>}
        </section>
      )}
    </>
  );
}

function StoryCard({
  href,
  kicker,
  image,
  onEnter,
  onLeave,
  children,
}: {
  href: string;
  kicker: string;
  image?: string | null;
  onEnter: () => void;
  onLeave: () => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      onFocus={onEnter}
      onBlur={onLeave}
      className="group relative flex flex-col overflow-hidden border border-line bg-surface/60 p-6 transition-[border-color,background-color,transform] duration-300 hover:-translate-y-0.5 hover:border-accent/50 hover:bg-surface"
    >
      <div className="flex items-start justify-between gap-4">
        <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent">{kicker}</p>
        {image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" loading="lazy" className="-mt-2 h-12 w-12 shrink-0 object-contain opacity-90" />
        )}
      </div>
      <div className="mt-3 flex-1">{children}</div>
      <span aria-hidden className="mt-5 font-mono text-[11px] uppercase tracking-[0.2em] text-ink-4 transition-colors group-hover:text-ink-2">
        Open →
      </span>
    </Link>
  );
}
