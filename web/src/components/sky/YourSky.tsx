"use client";

// "Your sky": pick a place, then see which satellites had it in view over the
// last 24 hours, which will in the next 24, when the crewed stations can be
// seen with the naked eye, and replay any pass in 3D and in plan view.
//
// All orbit maths runs in the browser from the TLEs the tracker already uses
// (one ~2 MB download, cached). State lives in the URL so any place or pass is
// a shareable link: ?lat=…&lng=…&n=…&p=<norad>-<unix seconds>.

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import type { SatRec } from "satellite.js";
import { loadCatalog } from "@/lib/localTracker";
import { SKY_CATALOG, KIND_LABEL } from "@/lib/sky/catalog";
import { compass, elevationDeg, findPasses, subPoint, type Pass, type Place } from "@/lib/sky/passes";
import { centralAngleDeg } from "@/lib/sky/sun";
import { HudFrame } from "@/components/hud/Frame";
import { HudClock, HudProvenance } from "@/components/hud/Provenance";
import { PlaceSearch } from "./PlaceSearch";
import { PassPlan } from "./PassPlan";
import { SkyTimeline } from "./SkyTimeline";

type GlobeProps = { place: Place | null; pass: Pass | null; rec: SatRec | null; sceneTime: number };
const WINDOW_MS = 24 * 3_600_000;
const REPLAY_SPAN_MS = 6 * 60_000;
const REPLAY_DURATION_MS = 10_000;

const rtf = typeof Intl !== "undefined" ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }) : null;
function relative(t: number, now: number): string {
  const min = Math.round((t - now) / 60_000);
  if (!rtf) return "";
  if (Math.abs(min) < 60) return rtf.format(min, "minute");
  const h = Math.round(min / 60);
  return rtf.format(h, "hour");
}
const clock = (t: number) => new Date(t).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

function readUrl(): { place: Place | null; passId: string | null } {
  const q = new URLSearchParams(window.location.search);
  const lat = Number(q.get("lat"));
  const lng = Number(q.get("lng"));
  const place = q.get("lat") && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng, name: q.get("n") || `${lat.toFixed(2)}, ${lng.toFixed(2)}` }
    : null;
  return { place, passId: q.get("p") };
}

function writeUrl(place: Place | null, passId: string | null) {
  const q = new URLSearchParams();
  if (place) {
    q.set("lat", place.lat.toFixed(4));
    q.set("lng", place.lng.toFixed(4));
    q.set("n", place.name);
  }
  if (passId) q.set("p", passId);
  const s = q.toString();
  window.history.replaceState(null, "", s ? `?${s}` : window.location.pathname);
}

/** One plain-English sentence explaining what a pass meant for the place. */
export function explain(p: Pass, place: Place, now: number): string {
  const future = p.t > now;
  const name = p.sat.name;
  const where = `${Math.round(p.distKm).toLocaleString()} km ${compass(p.azimuthDeg)} of ${place.name}`;
  if (p.sat.kind === "station") {
    const up = `${Math.round(p.elevationDeg)}° above the ${compass(p.azimuthDeg)} horizon`;
    if (p.nakedEye) return `${name} ${future ? "will climb" : "climbed"} ${up}, sunlit against a dark sky: bright enough to see with your own eyes.`;
    if (p.light !== "night") return `${name} ${future ? "will pass" : "passed"} ${up}, but in ${p.light === "day" ? "daylight" : "twilight"} it's too faint to spot.`;
    return `${name} ${future ? "will pass" : "passed"} ${up}, but inside Earth's shadow, so it ${future ? "won't" : "couldn't"} be seen.`;
  }
  const strip = `${place.name} ${future ? "will sit" : "sat"} inside its ${p.sat.swathKm?.toLocaleString()} km strip`;
  const head = `${name} ${future ? "will fly" : "flew"} ${where}, looking ${Math.round(p.offNadirDeg)}° sideways. ${strip}`;
  if (p.sat.kind === "radar") return `${head}. Radar sees through cloud and darkness, at ${p.sat.pixelM} m detail.`;
  if (p.sat.kind === "optical")
    return p.light === "day"
      ? `${head}, in daylight, at ${p.sat.pixelM} m detail: ${future ? "a" : "a real"} chance of a sharp photo.`
      : `${head}, but it ${future ? "will be" : "was"} dark there, so the camera ${future ? "will have" : "had"} nothing to record.`;
  return p.light === "day"
    ? `${head}, in daylight, at ${p.sat.pixelM} m per pixel: enough to see weather, coastlines and cities.`
    : `${head} at night: infrared and city lights rather than a colour picture.`;
}

export default function YourSky() {
  const [place, setPlace] = useState<Place | null>(null);
  const [recs, setRecs] = useState<Map<number, SatRec> | null>(null);
  const [allRecs, setAllRecs] = useState<SatRec[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [passes, setPasses] = useState<Pass[] | null>(null);
  const [windowStart, setWindowStart] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sceneTime, setSceneTime] = useState<number>(() => Date.now());
  const [replaying, setReplaying] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [Globe, setGlobe] = useState<ComponentType<GlobeProps> | null>(null);
  const [copied, setCopied] = useState(false);
  const pendingPass = useRef<string | null>(null);

  // Restore from the URL, load the 3D stage and the orbit catalogue.
  useEffect(() => {
    const { place: p, passId } = readUrl();
    if (p) setPlace(p);
    pendingPass.current = passId;
    import("./SkyGlobe").then((m) => setGlobe(() => m.default)).catch(() => {});
    loadCatalog()
      .then((entries) => {
        const wanted = new Set(SKY_CATALOG.map((s) => s.norad));
        const m = new Map<number, SatRec>();
        for (const e of entries) if (wanted.has(e.norad)) m.set(e.norad, e.rec);
        setRecs(m);
        setAllRecs(entries.map((e) => e.rec));
      })
      .catch(() => setLoadErr("Couldn't load orbit data. Please refresh to try again."));
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Compute passes after paint (≈0.4 s of SGP4 for 48 h × 21 satellites).
  useEffect(() => {
    if (!place || !recs) return;
    setPasses(null);
    const t = setTimeout(() => {
      const start = Date.now() - WINDOW_MS;
      setWindowStart(start);
      const list = findPasses(recs, place, start, start + 2 * WINDOW_MS);
      setPasses(list);
      const wantedPass = pendingPass.current;
      pendingPass.current = null;
      if (wantedPass && list.some((p) => p.id === wantedPass)) {
        setSelectedId(wantedPass);
        setSceneTime(list.find((p) => p.id === wantedPass)!.t);
      }
    }, 30);
    return () => clearTimeout(t);
  }, [place, recs]);

  useEffect(() => {
    if (!selectedId && !replaying) setSceneTime(now);
  }, [now, selectedId, replaying]);

  useEffect(() => {
    if (place || selectedId) writeUrl(place, selectedId);
  }, [place, selectedId]);

  const selected = useMemo(() => passes?.find((p) => p.id === selectedId) ?? null, [passes, selectedId]);
  const selectedRec = selected && recs ? recs.get(selected.sat.norad) ?? null : null;

  // How many catalogued objects are above this place's horizon right now.
  const aboveNow = useMemo(() => {
    if (!place || !allRecs) return null;
    let n = 0;
    const t = Math.floor(now / 30_000) * 30_000; // refresh every 30 s
    for (const rec of allRecs) {
      const p = subPoint(rec, t);
      if (p && elevationDeg(centralAngleDeg(place.lat, place.lng, p.lat, p.lng), p.altKm) > 0) n++;
    }
    return n;
  }, [place, allRecs, Math.floor(now / 30_000)]); // eslint-disable-line react-hooks/exhaustive-deps

  const choosePlace = useCallback((p: Place) => {
    setSelectedId(null);
    setReplaying(false);
    setPlace(p);
  }, []);

  const selectPass = useCallback((p: Pass | null) => {
    setReplaying(false);
    setSelectedId(p?.id ?? null);
    setSceneTime(p ? p.t : Date.now());
  }, []);

  // Replay: sweep the scene clock across the pass.
  useEffect(() => {
    if (!replaying || !selected) return;
    const start = performance.now();
    let raf = 0;
    const step = () => {
      const f = Math.min(1, (performance.now() - start) / REPLAY_DURATION_MS);
      setSceneTime(selected.t - REPLAY_SPAN_MS + f * 2 * REPLAY_SPAN_MS);
      if (f < 1) raf = requestAnimationFrame(step);
      else setReplaying(false);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [replaying, selected]);

  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the URL bar already holds the link */
    }
  };

  const past = passes?.filter((p) => p.t <= now) ?? [];
  const next = passes?.filter((p) => p.t > now) ?? [];
  const framedPast = past.filter((p) => p.imaged).length;
  const framedNext = next.filter((p) => p.imaged).length;
  const eyeNext = next.filter((p) => p.nakedEye);
  const firstEye = eyeNext[0];
  const idx = selected && passes ? passes.findIndex((p) => p.id === selected.id) : -1;

  return (
    <div className="relative h-[100svh] w-full overflow-hidden bg-void pt-16 max-lg:h-auto max-lg:min-h-[100svh]">
      {/* Stage */}
      <div className={`absolute inset-0 top-16 max-lg:relative max-lg:inset-auto max-lg:top-0 max-lg:h-[55svh] ${place ? "lg:right-[480px]" : ""}`}>
        {Globe ? <Globe place={place} pass={selected} rec={selectedRec} sceneTime={sceneTime} /> : <div className="hero-planet-body m-auto h-1/2 w-1/2 opacity-40" />}
      </div>
      <HudFrame className="top-[4.75rem] max-lg:hidden" />

      <div className="pointer-events-none absolute right-8 top-24 z-10 max-lg:hidden">
        <HudClock sceneTime={selected ? sceneTime : null} />
      </div>

      {/* Intro copy: no place yet */}
      {!place && (
        <div className="relative z-10 flex h-full max-w-xl flex-col justify-center px-8 sm:px-12 max-lg:h-auto max-lg:py-10">
          <p className="eyebrow">Your sky · live orbits</p>
          <h1 className="mt-5 text-title font-light uppercase tracking-tight">
            Your sky,
            <br />
            <span className="text-accent">decoded.</span>
          </h1>
          <p className="mt-6 max-w-md text-base leading-relaxed text-ink-2">
            Pick any place on Earth. See which satellites had it in view over the last day, which come next, and when you can spot a space station with your own eyes.
          </p>
          <div className="mt-10">
            <PlaceSearch onPick={choosePlace} />
          </div>
          {loadErr && <p className="mt-6 text-sm text-danger">{loadErr}</p>}
        </div>
      )}

      {/* Side panel */}
      {place && (
        <aside className="relative z-10 ml-auto flex h-full w-full flex-col border-l border-line bg-void/85 backdrop-blur-md lg:absolute lg:bottom-24 lg:right-8 lg:top-36 lg:h-auto lg:w-[440px] lg:border">
          <div className="flex items-center gap-3 border-b border-line px-5 py-3">
            <div className="flex-1">
              <PlaceSearch onPick={choosePlace} compact />
            </div>
          </div>

          {/* key: opening another pass or the summary starts scrolled to the top */}
          <div key={selectedId ?? "summary"} className="flex-1 overflow-y-auto px-5 py-5">
            {!passes && <p className="font-mono text-xs uppercase tracking-[0.2em] text-ink-3">{recs ? "Computing passes…" : "Loading 16,000 orbits…"}</p>}

            {passes && !selected && (
              <>
                <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">02 / Summary · {place.name}</p>
                <h2 className="mt-3 text-2xl font-light leading-snug text-ink-2">
                  In the last 24 hours, <span className="text-ink">{framedPast} satellite cameras</span> had <span className="text-accent">{place.name}</span> in frame.{" "}
                  <span className="text-ink">{framedNext} more</span> will in the next 24.
                </h2>
                <p className="mt-4 text-sm leading-relaxed text-ink-2">
                  {firstEye
                    ? `You can see ${firstEye.sat.name} with your own eyes ${relative(firstEye.t, now)} (${clock(firstEye.t)}): look ${compass(firstEye.azimuthDeg)}, ${Math.round(firstEye.elevationDeg)}° up.`
                    : "No crewed station will be visible from here in the next 24 hours."}
                  {aboveNow != null && ` Right now, ${aboveNow.toLocaleString()} catalogued objects are above this horizon.`}
                </p>

                <div className="mt-6 grid grid-cols-2 border-t border-line">
                  <Stat value={framedPast} label="In frame · last 24 h" accent />
                  <Stat value={framedNext} label="In frame · next 24 h" />
                  <Stat value={eyeNext.length} label="Naked-eye station passes" />
                  <Stat value={aboveNow ?? "—"} label="Above the horizon now" />
                </div>

                <PassList title="Coming up" passes={next.slice(0, 8)} now={now} onSelect={selectPass} />
                <PassList title="Earlier" passes={past.slice(-8).reverse()} now={now} onSelect={selectPass} />
              </>
            )}

            {passes && selected && selectedRec && (
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <button type="button" onClick={() => selectPass(null)} className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-3 hover:text-ink">
                      ← Summary
                    </button>
                    <h2 className="text-2xl font-light uppercase tracking-tight">{selected.sat.name}</h2>
                    <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.16em] text-ink-3">
                      {KIND_LABEL[selected.sat.kind]} · {selected.sat.operator}
                    </p>
                    <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.16em] text-ink-2">
                      {clock(selected.t)} · {relative(selected.t, now)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 font-mono text-[11px] text-ink-3">
                    <span>
                      {idx + 1} / {passes.length}
                    </span>
                    <button type="button" aria-label="Previous pass" disabled={idx <= 0} onClick={() => selectPass(passes[idx - 1])} className="ml-2 border border-line-strong px-2 py-1 disabled:opacity-30">
                      ‹
                    </button>
                    <button type="button" aria-label="Next pass" disabled={idx >= passes.length - 1} onClick={() => selectPass(passes[idx + 1])} className="border border-line-strong px-2 py-1 disabled:opacity-30">
                      ›
                    </button>
                  </div>
                </div>

                <div className="mt-5 border border-line">
                  <PassPlan pass={selected} rec={selectedRec} place={place} sceneTime={sceneTime} />
                </div>

                <p className="mt-4 text-sm leading-relaxed text-ink-2">{explain(selected, place, now)}</p>

                <div className="mt-5 grid grid-cols-2 border-t border-line">
                  <Stat value={`${Math.round(selected.altKm)} km`} label="Altitude" />
                  <Stat value={selected.sat.kind === "station" ? `${Math.round(selected.elevationDeg)}°` : `${selected.offNadirDeg.toFixed(1)}°`} label={selected.sat.kind === "station" ? "Height in your sky" : "Looked sideways (off-nadir)"} />
                  <Stat value={selected.sat.pixelM ? `${selected.sat.pixelM} m` : "—"} label="Detail per pixel" />
                  <Stat value={`${Math.round(selected.sunElevDeg)}°`} label={`Sun here · ${selected.light}`} />
                </div>

                <div className="mt-5 flex gap-2">
                  <button type="button" onClick={() => setReplaying(true)} className="btn btn-primary flex-1">
                    ▶ {replaying ? "Replaying…" : "Replay pass"}
                  </button>
                  <button type="button" onClick={share} className="btn btn-secondary">
                    {copied ? "Link copied" : "Share"}
                  </button>
                </div>
                <a href={`/satellites/${selected.sat.slug}`} className="mt-3 block font-mono text-[10px] uppercase tracking-[0.2em] text-ink-3 hover:text-accent">
                  Open {selected.sat.name} dossier →
                </a>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Timeline */}
      {place && passes && (
        <div className="relative z-10 px-4 pb-4 lg:absolute lg:bottom-24 lg:left-8 lg:right-[480px] lg:px-0 lg:pb-0">
          <SkyTimeline passes={passes} place={place} from={windowStart} to={windowStart + 2 * WINDOW_MS} now={now} sceneTime={selected ? sceneTime : null} selectedId={selectedId} onSelect={selectPass} />
        </div>
      )}

      <div className="relative z-10 px-4 pb-5 lg:absolute lg:bottom-8 lg:left-8 lg:right-8 lg:px-0 lg:pb-0">
        <HudProvenance />
      </div>
    </div>
  );
}

function Stat({ value, label, accent = false }: { value: number | string; label: string; accent?: boolean }) {
  return (
    <div className="border-b border-line py-3 pr-3 odd:border-r odd:pr-3 even:pl-4">
      <div className={`font-mono text-2xl tabular-nums ${accent ? "text-accent" : "text-ink"}`}>{typeof value === "number" ? value.toLocaleString() : value}</div>
      <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.18em] text-ink-3">{label}</div>
    </div>
  );
}

function PassList({ title, passes, now, onSelect }: { title: string; passes: Pass[]; now: number; onSelect: (p: Pass) => void }) {
  if (passes.length === 0) return null;
  return (
    <div className="mt-7">
      <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">{title}</p>
      <ul className="divide-y divide-line border-y border-line">
        {passes.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => onSelect(p)} className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-surface-2/60">
              <span className={`h-2 w-2 shrink-0 ${p.imaged || p.nakedEye ? "bg-accent" : "bg-accent-blue/60"} ${p.sat.kind === "station" ? "rounded-full" : "rotate-45"}`} />
              <span className="flex-1">
                <span className="block text-sm text-ink">{p.sat.name}</span>
                <span className="block font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
                  {Math.round(p.distKm)} km away · {p.sat.kind === "station" ? `${Math.round(p.elevationDeg)}° up` : `${Math.round(p.offNadirDeg)}° sideways`} · {p.light}
                </span>
              </span>
              <span className="text-right font-mono text-[10px] uppercase tracking-[0.12em] text-ink-2">
                {clock(p.t)}
                <span className="block text-ink-4">{relative(p.t, now)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
