"use client";

// The panels beside the Your Sky map: the hover card, "Above now", "Passes",
// "Satellite" (details of the selected object) and "Sky" (Sun, Moon, clouds).
// Everything shown is computed from orbits or fetched; nothing is filled in.

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Entry } from "@/lib/localTracker";
import { rpcFetch } from "@/lib/rpc";
import type { AboveDot } from "@/lib/sky/bulk";
import { inclinationDeg, intlDesignator, periodMin } from "@/lib/sky/bulk";
import { compass16, heightWords, inTime, motionLabel, motionOf, visibilityExplanation, type Closest } from "@/lib/sky/explain";
import { darknessAt, elevationRingRadiusKm, look as lookAt, moonState, sunTimes } from "@/lib/sky/observe";
import { countdown, passDuration, passIntel, revisitExplanation, span as fmtSpan } from "@/lib/sky/intel";
import { SKY_CATALOG } from "@/lib/sky/catalog";
import { sunElevation } from "@/lib/sky/sun";
import type { Look, Observer, Pass } from "@/lib/sky/types";
import { offNadirDeg, type Place } from "@/lib/sky/passes";
import { cloudAt, fmtTime, tleEpoch, type PlaceInfo, type SatMeta } from "./useSkyData";
import { PassImage, hasPassImage } from "./PassImage";
import { LatestPhotos, ScenePhoto, hasScenePhoto, type PlacePhoto } from "./ScenePhoto";
import { TimeLapse } from "./TimeLapse";

export type Tab = "now" | "passes" | "sat" | "sky";

const t2 = (t: number, tz: string) => fmtTime(t, tz, { hour: "2-digit", minute: "2-digit" });
const day = (t: number, tz: string) => fmtTime(t, tz, { weekday: "short", day: "numeric", month: "short" });

const VIS_LABEL: Record<Pass["visibility"], string> = {
  visible: "Visible to the eye",
  daylight: "Daylight",
  eclipsed: "In Earth's shadow",
  low: "Too low",
  faint: "Too faint / unknown",
};
const VIS_TONE: Record<Pass["visibility"], string> = {
  visible: "border-accent/50 text-accent",
  daylight: "border-line-strong text-ink-3",
  eclipsed: "border-line-strong text-ink-3",
  low: "border-line-strong text-ink-4",
  faint: "border-line-strong text-ink-3",
};

/** A number that eases to its new value instead of jumping. */
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const a = from.current;
    if (a === value) return;
    const start = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const f = Math.min(1, (t - start) / 600);
      setShown(Math.round(a + (value - a) * (1 - (1 - f) ** 3)));
      if (f < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{shown.toLocaleString()}</>;
}

function H({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-2 mt-6 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4 first:mt-0">{children}</h2>;
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  if (v == null || v === "") return null;
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-1.5 text-sm">
      <dt className="text-ink-3">{k}</dt>
      <dd className="text-right font-mono tabular-nums text-ink">{v}</dd>
    </div>
  );
}

const category = (m: SatMeta | null) => [m?.purpose, m?.constellation].filter(Boolean).join(" · ") || null;

// ── hover card ──────────────────────────────────────────────────────────────

export function HoverCard({
  x,
  y,
  norad,
  name,
  meta,
  entry,
  look,
  closest,
  simTime,
  tz,
}: {
  x: number;
  y: number;
  norad: number;
  name: string;
  meta: SatMeta | null;
  entry: Entry;
  look: Look;
  closest: Closest | null;
  simTime: number;
  tz: string;
}) {
  const motion = motionOf(look, closest, simTime);
  const up = look.elevation > 0;
  return (
    <div
      className="pointer-events-none absolute z-20 w-72 border border-line-strong bg-void/95 p-3 shadow-2xl backdrop-blur"
      style={{ left: Math.max(8, x + 16), top: Math.max(8, y - 20), transform: x > 520 ? "translateX(calc(-100% - 32px))" : undefined }}
      role="status"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-ink">{name}</span>
        <span className="shrink-0 font-mono text-[10px] text-ink-4">#{norad}</span>
      </div>
      {category(meta) && <p className="mt-0.5 truncate font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3">{category(meta)}</p>}
      <p className={`mt-2 text-xs ${motion === "overhead" ? "text-accent" : motion === "approaching" ? "text-accent" : "text-ink-2"}`}>
        {motionLabel(motion, up)}
        {closest && motion !== "overhead" && ` · closest ${inTime(closest.t - simTime)} (${t2(closest.t, tz)}, ${Math.round(closest.elevation)}° up)`}
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
        <dt className="text-ink-4">Elevation</dt>
        <dd className="text-right text-ink">{look.elevation.toFixed(1)}°</dd>
        <dt className="text-ink-4">Direction</dt>
        <dd className="text-right text-ink">
          {compass16(look.azimuth)} {Math.round(look.azimuth)}°
        </dd>
        <dt className="text-ink-4">Altitude</dt>
        <dd className="text-right text-ink">{Math.round(look.altKm).toLocaleString()} km</dd>
        <dt className="text-ink-4">Speed</dt>
        <dd className="text-right text-ink">{look.speedKmS.toFixed(2)} km/s</dd>
        <dt className="text-ink-4">Distance</dt>
        <dd className="text-right text-ink">{Math.round(look.rangeKm).toLocaleString()} km</dd>
        <dt className="text-ink-4">Inclination</dt>
        <dd className="text-right text-ink">{inclinationDeg(entry.rec).toFixed(1)}°</dd>
        <dt className="text-ink-4">Position</dt>
        <dd className="text-right text-ink">
          {look.lat.toFixed(2)}, {look.lng.toFixed(2)}
        </dd>
        <dt className="text-ink-4">Sunlit</dt>
        <dd className="text-right text-ink">{look.sunlit ? "Yes" : "No (shadow)"}</dd>
      </dl>
      <p className="mt-2 font-mono text-[9px] uppercase tracking-[0.18em] text-ink-4">Click for details & passes</p>
    </div>
  );
}

// ── pass row ────────────────────────────────────────────────────────────────

function PassRow({ p, name, tz, simTime, selected, cloud, onSelect, onWatch }: { p: Pass; name: string; tz: string; simTime: number; selected?: boolean; cloud: number | null; onSelect: () => void; onWatch: () => void }) {
  const live = (p.rise?.t ?? -Infinity) <= simTime && simTime <= (p.set?.t ?? Infinity);
  return (
    <li className={`border-b border-line ${selected ? "bg-accent/[0.07]" : ""}`}>
      <div className="flex items-start gap-3 py-2.5">
        <button type="button" onClick={onSelect} className="min-w-0 flex-1 text-left">
          <span className="flex items-center gap-2">
            {live && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent" aria-label="In the sky now" />}
            <span className="truncate text-sm text-ink hover:text-accent">{name}</span>
          </span>
          <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-[0.1em] text-ink-3">
            {p.rise ? t2(p.rise.t, tz) : "already up"} → {p.set ? t2(p.set.t, tz) : "still up"} · {Math.round(p.max.elevation)}° max · {p.rise ? compass16(p.rise.azimuth) : "—"}→{p.set ? compass16(p.set.azimuth) : "—"}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className={`border px-1.5 font-mono text-[9px] uppercase tracking-[0.12em] ${VIS_TONE[p.visibility]}`}>{VIS_LABEL[p.visibility]}</span>
            {p.overhead && <span className="border border-accent/50 px-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-accent">Overhead</span>}
            {hasScenePhoto(p.norad) && p.sunElevation > 0 && (
              <span className="border border-emerald-400/50 px-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-emerald-300" title="This satellite photographs the ground; the real photo shows once the pass has happened and is published">
                📷 {p.max.t <= simTime ? "Photo" : "Photo later"}
              </span>
            )}
            {p.visibility === "visible" && cloud != null && <span className="font-mono text-[9px] text-ink-4">{Math.round(cloud)}% cloud</span>}
          </span>
        </button>
        <div className="shrink-0 text-right">
          <div className="font-mono text-[11px] tabular-nums text-ink-2">{day(p.max.t, tz)}</div>
          <div className="font-mono text-[10px] text-ink-4">{inTime(p.max.t - simTime)}</div>
          <button type="button" onClick={onWatch} className="mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-accent hover:underline">
            ▶ Watch
          </button>
        </div>
      </div>
    </li>
  );
}

// ── Above now ───────────────────────────────────────────────────────────────

export function NowTab({
  place,
  dots,
  passes,
  computing,
  simTime,
  live,
  tz,
  info,
  nameOf,
  newestEpoch,
  onSelect,
  onHover,
  onWatch,
}: {
  place: Place;
  dots: AboveDot[];
  passes: Pass[] | null;
  computing: boolean;
  simTime: number;
  live: boolean;
  tz: string;
  info: PlaceInfo | null;
  nameOf: (n: number) => string;
  newestEpoch: number | null;
  onSelect: (n: number) => void;
  onHover: (n: number | null) => void;
  onWatch: (p: Pass) => void;
}) {
  const sorted = useMemo(() => [...dots].sort((a, b) => b.elevation - a.elevation), [dots]);
  const overhead = sorted.filter((d) => d.elevation >= 60);
  const nextEye = passes?.find((p) => p.visibility === "visible" && p.max.t > simTime) ?? null;
  const lastEye = passes ? [...passes].reverse().find((p) => p.visibility === "visible" && p.max.t <= simTime) ?? null : null;
  const upNow = passes?.filter((p) => (p.rise?.t ?? -Infinity) <= simTime && simTime <= (p.set?.t ?? Infinity) && p.max.elevation >= 10) ?? [];

  return (
    <div>
      <p className="text-2xl font-light leading-snug text-ink-2">
        <span className="text-accent">
          <CountUp value={dots.length} />
        </span>{" "}
        tracked objects are above <span className="text-ink">{place.name}</span> {live ? "right now" : `at ${t2(simTime, tz)} on ${day(simTime, tz)}`}.
      </p>
      <p className="mt-2 text-sm leading-relaxed text-ink-3">
        {overhead.length ? `${overhead.length} of them are high overhead (60° or more). ` : "None is high overhead (60°+) at this moment. "}
        Most are too faint to see; the ones worth looking for are below.
      </p>
      <NextPassCard passes={passes} simTime={simTime} tz={tz} nameOf={nameOf} onWatch={onWatch} />

      <H>Can I see one tonight?</H>
      {computing && !passes && <p className="text-sm text-ink-3">Predicting passes…</p>}
      {nextEye ? (
        <div className="border border-accent/40 bg-accent/[0.05] p-3">
          <p className="text-sm text-ink">
            <strong className="font-medium">{nameOf(nextEye.norad)}</strong> {inTime(nextEye.max.t - simTime)}: look {nextEye.rise ? compass16(nextEye.rise.azimuth) : ""} at {nextEye.rise ? t2(nextEye.rise.t, tz) : t2(nextEye.max.t, tz)}, it climbs to {Math.round(nextEye.max.elevation)}° ({heightWords(nextEye.max.elevation)}) and sets {nextEye.set ? `in the ${compass16(nextEye.set.azimuth)} at ${t2(nextEye.set.t, tz)}` : "later"}.
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-3">{visibilityExplanation(nextEye, cloudAt(info, nextEye.max.t))}</p>
          <button type="button" onClick={() => onWatch(nextEye)} className="mt-2 font-mono text-[10px] uppercase tracking-[0.16em] text-accent hover:underline">
            ▶ Watch this pass
          </button>
        </div>
      ) : (
        passes && <p className="text-sm text-ink-3">No naked-eye pass of the satellites we predict in the next 24 hours from here.{lastEye ? ` The last one was ${nameOf(lastEye.norad)} ${inTime(lastEye.max.t - simTime)}.` : ""}</p>
      )}

      {upNow.length > 0 && (
        <>
          <H>Crossing your sky now</H>
          <ul>
            {upNow.map((p) => (
              <PassRow key={p.id} p={p} name={nameOf(p.norad)} tz={tz} simTime={simTime} cloud={cloudAt(info, p.max.t)} onSelect={() => onSelect(p.norad)} onWatch={() => onWatch(p)} />
            ))}
          </ul>
        </>
      )}

      <H>{place.name} from space</H>
      <TimeLapse lat={place.lat} lng={place.lng} place={place.name} />

      <H>Highest above you</H>
      <ul className="divide-y divide-line border-y border-line">
        {sorted.slice(0, 12).map((d) => (
          <li key={d.norad}>
            <button
              type="button"
              onClick={() => onSelect(d.norad)}
              onPointerEnter={() => onHover(d.norad)}
              onPointerLeave={() => onHover(null)}
              className="flex w-full items-center gap-3 py-2 text-left hover:bg-surface"
            >
              <span className="w-12 shrink-0 font-mono text-sm tabular-nums text-ink">{Math.round(d.elevation)}°</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink-2">{nameOf(d.norad)}</span>
                <span className="block font-mono text-[10px] text-ink-4">
                  {compass16(d.azimuth)} · {Math.round(d.altKm).toLocaleString()} km up · {Math.round(d.rangeKm).toLocaleString()} km away
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      {newestEpoch && (
        <p className="mt-6 text-xs leading-relaxed text-ink-4">
          Positions from the latest published orbits (TLEs from CelesTrak / Space-Track, newest {inTime(newestEpoch - Date.now())}), propagated with SGP4 in your browser. Accuracy is typically within a few km for fresh elements.
        </p>
      )}
    </div>
  );
}

// ── Passes ──────────────────────────────────────────────────────────────────

export function PassesTab({
  passes,
  computing,
  computingLong,
  pastDays,
  onPastDays,
  simTime,
  tz,
  info,
  nameOf,
  selectedPassId,
  notableCount,
  onSelect,
  onWatch,
  observer = null,
  onPickPhoto,
  photoBusy = false,
  photoMiss = false,
}: {
  observer?: { lat: number; lng: number; name: string } | null;
  onPickPhoto: (p: PlacePhoto) => void;
  photoBusy?: boolean;
  photoMiss?: boolean;
  passes: Pass[] | null;
  computing: boolean;
  computingLong: boolean;
  pastDays: number;
  onPastDays: (d: 7 | 30) => void;
  simTime: number;
  tz: string;
  info: PlaceInfo | null;
  nameOf: (n: number) => string;
  selectedPassId: string | null;
  notableCount: number;
  onSelect: (p: Pass) => void;
  onWatch: (p: Pass) => void;
}) {
  const [filter, setFilter] = useState<"all" | "visible" | "high" | "photo">("all");
  const [range, setRange] = useState<1 | 7 | 30>(1);
  const [limit, setLimit] = useState(30);
  const gallery = observer && (
    <>
      <LatestPhotos lat={observer.lat} lng={observer.lng} place={observer.name} tz={tz} busy={photoBusy} onPick={onPickPhoto} />
      {photoMiss && <p className="-mt-2 mb-4 text-xs text-ink-3">Couldn&apos;t match that photo to a calculated pass. Try another.</p>}
    </>
  );
  if (!passes)
    return (
      <div>
        {gallery}
        <p className="text-sm text-ink-3">{computing ? "Predicting rise, peak and set for every pass…" : "Loading…"}</p>
      </div>
    );
  const DAYMS = 86_400_000;
  const keep = (p: Pass) => p.max.elevation >= 10 && (filter === "all" || (filter === "visible" ? p.visibility === "visible" : filter === "photo" ? hasScenePhoto(p.norad) && p.sunElevation > 0 : p.max.elevation >= 60));
  const isUp = (p: Pass) => (p.rise?.t ?? -Infinity) <= simTime && simTime <= (p.set?.t ?? Infinity);
  const list = passes.filter(keep);
  const up = list.filter(isUp);
  const ahead = Math.min(range, 7);
  const next = list.filter((p) => !isUp(p) && p.max.t > simTime && p.max.t <= simTime + ahead * DAYMS);
  const past = list.filter((p) => !isUp(p) && p.max.t <= simTime && p.max.t >= simTime - range * DAYMS).reverse();
  const intel = passIntel(passes, simTime);
  const row = (p: Pass) => (
    <PassRow key={p.id} p={p} name={nameOf(p.norad)} tz={tz} simTime={simTime} selected={p.id === selectedPassId} cloud={cloudAt(info, p.max.t)} onSelect={() => onSelect(p)} onWatch={() => onWatch(p)} />
  );
  // rows under a heading per day (in the place's own time zone)
  const grouped = (ps: Pass[]) => {
    const out: React.ReactNode[] = [];
    let last = "";
    for (const p of ps.slice(0, limit)) {
      const d = day(p.max.t, tz);
      if (d !== last) {
        out.push(
          <li key={`day-${p.id}`} className="pt-3 font-mono text-[9px] uppercase tracking-[0.2em] text-ink-4">
            {d}
          </li>,
        );
        last = d;
      }
      out.push(row(p));
    }
    return out;
  };
  const more = (n: number) =>
    n > limit && (
      <button type="button" onClick={() => setLimit((l) => l + 60)} className="mt-2 w-full border border-line py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3 hover:text-ink">
        Show {Math.min(60, n - limit)} more
      </button>
    );
  const pick = (r: 1 | 7 | 30) => {
    setRange(r);
    setLimit(30);
    if (r === 30 && pastDays < 30) onPastDays(30);
  };
  const highlights: [string, Pass | null][] = [
    ["Next pass · ≥ 10°", intel.next],
    ["Next overhead · ≥ 80°", intel.nextOverhead],
    ["Next visible to the eye", intel.nextVisible],
    ["Highest · next 7 days", intel.highestNext],
  ];
  return (
    <div>
      {gallery}
      <div className="mb-4 grid grid-cols-2 gap-px border border-line bg-line">
        {highlights.map(([k, p]) => (
          <button key={k} type="button" disabled={!p} onClick={() => p && onSelect(p)} className="bg-void/80 p-2.5 text-left transition-colors hover:bg-surface disabled:cursor-default disabled:hover:bg-void/80">
            <span className="block font-mono text-[9px] uppercase tracking-[0.14em] text-ink-4">{k}</span>
            {p ? (
              <>
                <span className="mt-0.5 block truncate text-sm text-ink">{nameOf(p.norad)}</span>
                <span className="block font-mono text-[10px] text-ink-3">
                  {day(p.max.t, tz)} {t2(p.max.t, tz)} · {Math.round(p.max.elevation)}°
                </span>
                <span className="block font-mono text-[11px] tabular-nums text-accent">{(p.rise?.t ?? p.max.t) <= simTime ? "in your sky now" : `in ${countdown((p.rise?.t ?? p.max.t) - simTime)}`}</span>
              </>
            ) : (
              <span className="mt-1 block text-xs text-ink-4">{computingLong ? "Calculating…" : "None in the next 7 days"}</span>
            )}
          </button>
        ))}
      </div>
      <div className="mb-2 flex flex-wrap gap-1" role="group" aria-label="Time range">
        {(
          [
            [1, "24 hours"],
            [7, "7 days"],
            [30, "30 days back"],
          ] as const
        ).map(([r, l]) => (
          <button key={r} type="button" onClick={() => pick(r)} aria-pressed={range === r} className={`border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.12em] ${range === r ? "border-accent text-accent" : "border-line text-ink-3 hover:text-ink"}`}>
            {l}
          </button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label="Filter passes">
        {(
          [
            ["all", "All ≥ 10°"],
            ["visible", "Visible to the eye"],
            ["high", "High ≥ 60°"],
            ["photo", "📷 With photo"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k} className={`border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.12em] ${filter === k ? "border-accent text-accent" : "border-line text-ink-3 hover:text-ink"}`}>
            {l}
          </button>
        ))}
      </div>
      {up.length > 0 && (
        <>
          <H>In your sky now</H>
          <ul>{up.map(row)}</ul>
        </>
      )}
      <H>
        Next {ahead === 1 ? "24 hours" : "7 days"} · {next.length}
      </H>
      {next.length ? <ul>{grouped(next)}</ul> : <p className="text-sm text-ink-3">{computingLong && ahead > 1 ? "Calculating the next 7 days…" : "No passes match."}</p>}
      {more(next.length)}
      <H>
        Last {range === 1 ? "24 hours" : `${range} days`} · {past.length} · calculated
      </H>
      {range > pastDays ? <p className="text-sm text-ink-3">Calculating {range} days of passes…</p> : past.length ? <ul>{grouped(past)}</ul> : <p className="text-sm text-ink-3">No passes match.</p>}
      {more(past.length)}
      <p className="mt-6 text-xs leading-relaxed text-ink-4">
        Predicted for {notableCount} notable satellites (crewed stations, Hubble, Earth-observation and the largest objects in low orbit) plus any you select on the map. Earlier passes are calculated from today&apos;s orbital elements, not observed; the
        further from today, the less exact. Times in {tz}.{computingLong ? " Extending predictions…" : ""}
      </p>
    </div>
  );
}

function NextPassCard({ passes, simTime, tz, nameOf, onWatch }: { passes: Pass[] | null; simTime: number; tz: string; nameOf: (n: number) => string; onWatch: (p: Pass) => void }) {
  if (!passes) return null;
  const p = passIntel(passes, simTime).next;
  if (!p) return null;
  const start = p.rise?.t ?? p.max.t;
  const started = start <= simTime;
  const dur = passDuration(p);
  return (
    <div className="mt-5 border border-accent/40 bg-accent/[0.06] p-4">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-accent">{started ? "Crossing your sky now" : "Next pass over you"}</p>
        <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-ink-4">≥ 10° up</p>
      </div>
      <p className="mt-1 truncate text-lg text-ink">{nameOf(p.norad)}</p>
      <p className="font-mono text-3xl font-light tabular-nums text-ink">{started ? (p.max.t > simTime ? `peaks in ${countdown(p.max.t - simTime)}` : "overhead now") : countdown(start - simTime)}</p>
      <dl className="mt-3 grid grid-cols-4 gap-px border border-line bg-line text-center">
        {[
          ["Rises", p.rise ? t2(p.rise.t, tz) : "up", p.rise ? compass16(p.rise.azimuth) : ""],
          ["Highest", `${Math.round(p.max.elevation)}°`, t2(p.max.t, tz)],
          ["Sets", p.set ? t2(p.set.t, tz) : "later", p.set ? compass16(p.set.azimuth) : ""],
          ["Up for", dur ? fmtSpan(dur / 60_000) : "—", ""],
        ].map(([k, a, b]) => (
          <div key={k} className="bg-void/80 px-1 py-2">
            <dt className="font-mono text-[8px] uppercase tracking-[0.16em] text-ink-4">{k}</dt>
            <dd className="font-mono text-xs tabular-nums text-ink">{a}</dd>
            {b && <dd className="font-mono text-[9px] text-ink-3">{b}</dd>}
          </div>
        ))}
      </dl>
      <button type="button" onClick={() => onWatch(p)} className="mt-3 font-mono text-[10px] uppercase tracking-[0.16em] text-accent hover:underline">
        ▶ Watch this pass
      </button>
    </div>
  );
}

function Cell({ k, v, sub, accent }: { k: string; v: string; sub?: string; accent?: boolean }) {
  return (
    <div className="bg-void/80 px-3 py-2.5">
      <dt className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-4">{k}</dt>
      <dd className={`mt-1 font-mono text-lg tabular-nums ${accent ? "text-accent" : "text-ink"}`}>{v}</dd>
      {sub && <dd className="font-mono text-[10px] text-ink-3">{sub}</dd>}
    </div>
  );
}

/** One satellite over one place: counts, last / next, how often it returns and why. */
function PassIntelBlock({ passes, name, place, lat, rec, simTime, tz, pastDays, longPending }: { passes: Pass[]; name: string; place: string; lat: number; rec: Entry["rec"]; simTime: number; tz: string; pastDays: number; longPending: boolean }) {
  const r = passIntel(passes, simTime);
  const per = periodMin(rec);
  const peak = Math.max(1, ...r.perDay.map((d) => d.count));
  const { last, next } = r;
  return (
    <>
      <H>
        {name} over {place}
      </H>
      <p className="text-sm leading-relaxed text-ink-2">
        {r.count.past7d ? `It crossed your sky ${r.count.past7d} times in the last 7 days` : "It didn't climb 10° above your horizon in the last 7 days"}
        {pastDays >= 30 ? ` (${r.count.past30d} in 30 days)` : ""} and will {r.count.next7d ? `${r.count.next7d} more times` : "not"} in the next 7.
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-px border border-line bg-line">
        <Cell k="Next pass" v={next ? countdown((next.rise?.t ?? next.max.t) - simTime) : "—"} sub={next ? `${day(next.max.t, tz)} ${t2(next.rise?.t ?? next.max.t, tz)} · ${Math.round(next.max.elevation)}°` : "none in 7 days"} accent />
        <Cell k="Last pass" v={last ? inTime(last.max.t - simTime) : "—"} sub={last ? `${Math.round(last.max.elevation)}° max${passDuration(last) ? ` · up ${fmtSpan(passDuration(last)! / 60_000)}` : ""}` : "none in range"} />
        <Cell k="Comes back every" v={r.meanGapMin != null ? `~${fmtSpan(r.meanGapMin)}` : "—"} sub={r.minGapMin != null && r.maxGapMin != null ? `${fmtSpan(r.minGapMin)} to ${fmtSpan(r.maxGapMin)}` : "needs 2+ passes"} />
        <Cell k="Orbital period" v={`${per.toFixed(1)} min`} sub={`${(1440 / per).toFixed(1)} orbits a day`} />
      </dl>
      <div className="mt-4">
        <div className="flex h-16 items-end gap-0.5" aria-label="Passes per day: the last 7 days and the next 7">
          {r.perDay.map((d) => (
            <div key={d.offset} className="flex h-full flex-1 flex-col items-center justify-end" title={`${d.offset < 0 ? `${-d.offset - 1}–${-d.offset} days ago` : `${d.offset}–${d.offset + 1} days ahead`}: ${d.count} passes`}>
              <span className="mb-0.5 font-mono text-[8px] text-ink-4">{d.count || ""}</span>
              <div className={`w-full rounded-t-[2px] ${d.offset < 0 ? "bg-accent-blue/60" : "bg-accent/70"}`} style={{ height: `${(d.count / peak) * 70}%`, minHeight: d.count ? 2 : 0 }} />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between font-mono text-[9px] uppercase tracking-[0.14em] text-ink-4">
          <span>7 days ago</span>
          <span className="text-ink-2">now</span>
          <span>in 7 days</span>
        </div>
      </div>
      {r.recentGapsMin.length > 0 && <p className="mt-3 font-mono text-[10px] text-ink-3">Recent gaps between passes: {r.recentGapsMin.map((g) => fmtSpan(g)).join(" · ")}</p>}
      <p className="mt-2 text-xs leading-relaxed text-ink-3">{revisitExplanation(per, r.meanGapMin, lat, place)}</p>
      <ul className="mt-3 space-y-1 text-xs text-ink-2">
        {r.highestNext && (
          <li>
            Highest in the next 7 days: <span className="text-ink">{Math.round(r.highestNext.max.elevation)}°</span> on {day(r.highestNext.max.t, tz)} at {t2(r.highestNext.max.t, tz)}
          </li>
        )}
        <li>{r.nextOverhead ? <>Next straight overhead (≥ 80°): <span className="text-ink">{day(r.nextOverhead.max.t, tz)} {t2(r.nextOverhead.max.t, tz)}</span></> : "No overhead (≥ 80°) pass in the next 7 days."}</li>
        {r.nextVisible && (
          <li>
            Next visible to the eye: <span className="text-ink">{day(r.nextVisible.max.t, tz)} {t2(r.nextVisible.max.t, tz)}</span>
          </li>
        )}
      </ul>
      <p className="mt-3 text-[10px] leading-relaxed text-ink-4">
        Counts are passes climbing at least 10°. Earlier passes are calculated from today&apos;s orbital elements, not observed.{longPending ? " Extending to 7 days…" : ""}
      </p>
    </>
  );
}

// ── Satellite ───────────────────────────────────────────────────────────────

interface SatDetail {
  name?: string;
  cospar_id?: string | null;
  launch_date?: string | null;
  purpose?: string | null;
  purpose_detail?: string | null;
  description?: string | null;
  operator_name?: string | null;
  object_type?: string | null;
  status?: string | null;
  country?: string | null;
  owner_code?: string | null;
  slug?: string | null;
}

export function SatelliteTab({
  norad,
  entry,
  look,
  meta,
  name,
  passes,
  computing,
  selectedPassId,
  observer,
  simTime,
  tz,
  info,
  onSelectPass,
  onWatch,
  onClear,
  pastDays = 7,
  longPending = false,
  onClearest,
  replaying = false,
  onPickPhoto,
}: {
  norad: number | null;
  entry: Entry | null;
  look: Look | null;
  meta: SatMeta | null;
  name: string;
  passes: Pass[] | null;
  computing: boolean;
  selectedPassId: string | null;
  observer: Observer | null;
  simTime: number;
  tz: string;
  info: PlaceInfo | null;
  onSelectPass: (p: Pass) => void;
  onWatch: (p: Pass) => void;
  onClear: () => void;
  pastDays?: number;
  longPending?: boolean;
  /** Find the clearest recent photo of the place and replay its pass. */
  onClearest?: () => void;
  /** The replay clock is running (a photo waits for its capture moment). */
  replaying?: boolean;
  onPickPhoto?: (p: PlacePhoto) => void;
}) {
  const [detail, setDetail] = useState<SatDetail | null>(null);
  const slug = meta?.slug;
  useEffect(() => {
    setDetail(null);
    if (!slug) return;
    let alive = true;
    rpcFetch(`/satellites/${encodeURIComponent(slug)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && d && setDetail(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slug]);

  if (!norad) return <p className="text-sm leading-relaxed text-ink-3">Hover any dot on the map to identify it; click it (or a pass) to see its details, its track and when it next crosses your sky.</p>;
  if (!entry) return <p className="text-sm text-ink-3">No current orbit for NORAD {norad}.</p>;

  const sel = passes?.find((p) => p.id === selectedPassId) ?? null;
  const upcoming = passes?.filter((p) => p.max.t > simTime && p.max.elevation >= 10) ?? [];
  const recent = passes?.filter((p) => p.max.t <= simTime && p.max.elevation >= 10).reverse() ?? [];
  const epoch = tleEpoch(entry.rec);
  const ageH = (Date.now() - epoch) / 3_600_000;
  const row = (p: Pass) => (
    <PassRow key={p.id} p={p} name={name} tz={tz} simTime={simTime} selected={p.id === selectedPassId} cloud={cloudAt(info, p.max.t)} onSelect={() => onSelectPass(p)} onWatch={() => onWatch(p)} />
  );

  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-light text-ink">{name}</h2>
          <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3">
            NORAD {norad}
            {intlDesignator(entry.l1) && ` · ${intlDesignator(entry.l1)}`}
          </p>
        </div>
        <button type="button" onClick={onClear} className="shrink-0 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4 hover:text-ink">
          Clear ×
        </button>
      </div>

      {sel && (
        <div className="mt-4 border border-accent/40 bg-accent/[0.05] p-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-accent">Selected pass · {day(sel.max.t, tz)}</p>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
            {[
              ["Rises", sel.rise ? `${t2(sel.rise.t, tz)}` : "already up", sel.rise ? compass16(sel.rise.azimuth) : ""],
              ["Highest", t2(sel.max.t, tz), `${Math.round(sel.max.elevation)}° ${compass16(sel.max.azimuth)}`],
              ["Sets", sel.set ? t2(sel.set.t, tz) : "still up", sel.set ? compass16(sel.set.azimuth) : ""],
            ].map(([k, a, b]) => (
              <div key={k}>
                <dt className="font-mono text-[9px] uppercase tracking-[0.16em] text-ink-4">{k}</dt>
                <dd className="font-mono text-sm tabular-nums text-ink">{a}</dd>
                <dd className="font-mono text-[10px] text-ink-3">{b}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-sm text-ink-2">
            {sel.overhead ? "Passes straight over you" : `Passes ${heightWords(sel.max.elevation)}`}, closest {Math.round(sel.max.rangeKm).toLocaleString()} km away.
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
            <span className={`mr-1.5 border px-1 font-mono text-[9px] uppercase ${VIS_TONE[sel.visibility]}`}>{VIS_LABEL[sel.visibility]}</span>
            {visibilityExplanation(sel, cloudAt(info, sel.max.t))}
          </p>
          {observer &&
            (() => {
              const atMax = lookAt(entry.rec, observer, sel.max.t);
              if (!atMax) return null;
              const groundKm = elevationRingRadiusKm(atMax.altKm, sel.max.elevation);
              const cat = SKY_CATALOG.find((c) => c.norad === sel.norad);
              const offNadir = offNadirDeg(((groundKm / 6371) * 180) / Math.PI, atMax.altKm);
              const cloud = cloudAt(info, sel.max.t);
              return (
                <>
                  <dl className="mt-3 grid grid-cols-4 gap-px border border-line bg-line text-center">
                    {[
                      ["Altitude", `${Math.round(atMax.altKm)}`, "km"],
                      ["Off-nadir", `${offNadir.toFixed(1)}°`, ""],
                      ["Best pixel", cat?.pixelM ? `${cat.pixelM}` : "—", cat?.pixelM ? "m" : ""],
                      ["Cloud", cloud != null ? `${Math.round(cloud)}%` : "—", cloud != null ? "model" : ""],
                    ].map(([k, v, u]) => (
                      <div key={k} className="bg-void/80 px-1 py-2">
                        <dt className="font-mono text-[8px] uppercase tracking-[0.16em] text-ink-4">{k}</dt>
                        <dd className="font-mono text-base tabular-nums text-ink">
                          {v}
                          <span className="ml-0.5 text-[9px] text-ink-3">{u}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {!hasScenePhoto(sel.norad) && !hasPassImage(sel.norad) && (
                    <p className="mt-3 border border-line bg-surface/30 p-3 text-xs leading-relaxed text-ink-3">
                      <span className="block font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">Photo of this pass</span>
                      {cat?.kind === "station"
                        ? "Crewed stations don't publish routine imaging of the ground, so there's no photo of this pass."
                        : "This satellite's images aren't in a public archive Orbica can search, so there's no photo of this pass."}{" "}
                      Real pass photos are available for Sentinel-2, Landsat 8/9 (the actual scene) and Terra, Aqua, Suomi NPP, NOAA-20/21 (NASA&apos;s daily images): pick one of their passes in the Passes tab.
                    </p>
                  )}
                  {hasScenePhoto(sel.norad) && (
                    <>
                      <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-3">What it photographed of {observer.name}</p>
                      <ScenePhoto
                        norad={sel.norad}
                        t={sel.max.t}
                        daylight={sel.sunElevation > 0}
                        lat={observer.lat}
                        lng={observer.lng}
                        place={observer.name}
                        heading={trackHeading(entry.rec, observer, sel.max.t)}
                        onClearest={onClearest}
                        replay={{ simTime, playing: replaying }}
                        onPickPhoto={onPickPhoto}
                      />
                    </>
                  )}
                  {hasPassImage(sel.norad) && (
                    <>
                      <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-3">Its camera&apos;s view of {observer.name}</p>
                      <PassImage norad={sel.norad} t={sel.max.t} lat={observer.lat} lng={observer.lng} daylight={sel.sunElevation > 0} place={observer.name} groundKm={groundKm} swathKm={cat?.swathKm ?? null} />
                    </>
                  )}
                </>
              );
            })()}
          <button type="button" onClick={() => onWatch(sel)} className="mt-2 font-mono text-[10px] uppercase tracking-[0.16em] text-accent hover:underline">
            ▶ Replay this pass
          </button>
        </div>
      )}

      {look && observer && (
        <>
          <H>Right now from {observer.name}</H>
          <dl>
            <Row k="Above your horizon" v={look.elevation > 0 ? `Yes, ${look.elevation.toFixed(1)}° up` : `No (${look.elevation.toFixed(1)}°)`} />
            <Row k="Direction" v={`${compass16(look.azimuth)} · ${look.azimuth.toFixed(0)}°`} />
            <Row k="Distance" v={`${Math.round(look.rangeKm).toLocaleString()} km`} />
            <Row k="Moving" v={look.rangeRateKmS < 0 ? `towards you, ${Math.abs(look.rangeRateKmS).toFixed(2)} km/s` : `away, ${look.rangeRateKmS.toFixed(2)} km/s`} />
            <Row k="Position" v={`${look.lat.toFixed(3)}, ${look.lng.toFixed(3)}`} />
            <Row k="Altitude" v={`${Math.round(look.altKm).toLocaleString()} km`} />
            <Row k="Speed" v={`${look.speedKmS.toFixed(2)} km/s`} />
            <Row k="Sunlit" v={look.sunlit ? "Yes" : "No, in Earth's shadow"} />
          </dl>
        </>
      )}

      {passes && observer && <PassIntelBlock passes={passes} name={name} place={observer.name} lat={observer.lat} rec={entry.rec} simTime={simTime} tz={tz} pastDays={pastDays} longPending={longPending} />}
      <H>Next passes over you</H>
      {!passes && computing && <p className="text-sm text-ink-3">Predicting…</p>}
      {passes && (upcoming.length ? <ul>{upcoming.slice(0, 5).map(row)}</ul> : <p className="text-sm text-ink-3">No pass above 10° in the next 7 days.</p>)}
      {recent.length > 0 && (
        <>
          <H>Recent passes · calculated</H>
          <ul>{recent.slice(0, 5).map(row)}</ul>
        </>
      )}

      <H>Orbit</H>
      <dl>
        <Row k="Inclination" v={`${inclinationDeg(entry.rec).toFixed(2)}°`} />
        <Row k="Period" v={`${periodMin(entry.rec).toFixed(1)} min`} />
        <Row k="Eccentricity" v={entry.rec.ecco.toFixed(5)} />
        {(() => {
          const r = entry.rec as unknown as { a: number; alta: number; altp: number };
          const ER = 6378.135; // SGP4 (WGS-72) Earth radius
          return (
            <>
              <Row k="Semi-major axis" v={`${Math.round(r.a * ER).toLocaleString()} km`} />
              <Row k="Apogee / perigee" v={`${Math.round(r.alta * ER).toLocaleString()} / ${Math.round(r.altp * ER).toLocaleString()} km`} />
            </>
          );
        })()}
        <Row k="Orbit data" v={`${ageH < 48 ? `${Math.round(ageH)} h` : `${Math.round(ageH / 24)} days`} old`} />
      </dl>
      {ageH > 72 && <p className="mt-1 text-xs text-warning">These orbital elements are over 3 days old, so positions may be off by tens of km.</p>}

      {(detail || meta) && (
        <>
          <H>About it</H>
          <dl>
            <Row k="Type" v={detail?.object_type === "PAY" ? "Payload (satellite)" : detail?.object_type === "R/B" ? "Rocket body" : detail?.object_type === "DEB" ? "Debris" : detail?.object_type ?? null} />
            <Row k="Purpose" v={detail?.purpose ?? meta?.purpose ?? null} />
            <Row k="Constellation" v={meta?.constellation ?? null} />
            <Row k="Operator" v={detail?.operator_name ?? null} />
            <Row k="Owner" v={detail?.owner_code ?? meta?.owner ?? null} />
            <Row k="Launched" v={detail?.launch_date ?? null} />
            <Row k="Status" v={detail?.status ?? null} />
          </dl>
          {(detail?.purpose_detail || detail?.description) && <p className="mt-3 line-clamp-5 text-sm leading-relaxed text-ink-3">{detail?.purpose_detail || detail?.description}</p>}
          {slug && (
            <Link href={`/satellites/${slug}`} className="mt-3 inline-block font-mono text-[10px] uppercase tracking-[0.18em] text-accent hover:underline">
              Full {name} dossier →
            </Link>
          )}
        </>
      )}
    </div>
  );
}

// ── Sky: Sun, Moon, clouds ──────────────────────────────────────────────────

/** UTC ms of local midnight (in tz) for the day containing t. */
/** Ground-track heading (compass degrees) of the satellite at t, from its sub-point 10 s apart. */
function trackHeading(rec: Entry["rec"], observer: Observer, t: number): number | undefined {
  const a = lookAt(rec, observer, t - 5000);
  const b = lookAt(rec, observer, t + 5000);
  if (!a || !b) return undefined;
  const r = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

function localDayStart(t: number, tz: string): number {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
        .formatToParts(new Date(t))
        .map((p) => [p.type, p.value]),
    );
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
    const offset = asUtc - Math.floor(t / 1000) * 1000;
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day) - offset;
  } catch {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
}

export function SkyTab({ observer, simTime, tz, info, passes, nameOf, onWatch }: { observer: Observer; simTime: number; tz: string; info: PlaceInfo | null; passes: Pass[] | null; nameOf: (n: number) => string; onWatch: (p: Pass) => void }) {
  const dayStart = localDayStart(simTime, tz);
  const sun = useMemo(() => sunTimes(observer.lat, observer.lng, dayStart, dayStart + 86_400_000), [observer.lat, observer.lng, dayStart]);
  const moon = moonState(observer.lat, observer.lng, simTime);
  const sunEl = sunElevation(observer.lat, observer.lng, new Date(simTime));
  const dark = darknessAt(sunEl);
  const hours = Array.from({ length: 12 }, (_, i) => Math.floor(simTime / 3_600_000) * 3_600_000 + i * 3_600_000);
  const visible = passes?.filter((p) => p.visibility === "visible" && p.max.t > simTime) ?? [];
  const darkLabel: Record<string, string> = { day: "Daylight", civil: "Civil twilight", nautical: "Nautical twilight", astronomical: "Astronomical twilight", night: "Full night" };

  return (
    <div>
      <p className="text-lg font-light leading-snug text-ink-2">
        {darkLabel[dark]} at {t2(simTime, tz)}: the Sun is {Math.abs(sunEl).toFixed(0)}° {sunEl >= 0 ? "above" : "below"} the horizon.
        {dark === "day" ? " Satellites can't be seen against a daylight sky." : dark === "civil" ? " Too bright for all but the brightest satellites." : " Dark enough for sunlit satellites to shine."}
      </p>

      <H>Sun today · {day(dayStart + 43_200_000, tz)}</H>
      <dl>
        <Row k="Astronomical dawn" v={sun.astronomicalDawn ? t2(sun.astronomicalDawn, tz) : "—"} />
        <Row k="Civil dawn" v={sun.civilDawn ? t2(sun.civilDawn, tz) : "—"} />
        <Row k="Sunrise" v={sun.sunrise ? t2(sun.sunrise, tz) : "none today"} />
        <Row k="Solar noon" v={t2(sun.solarNoon, tz)} />
        <Row k="Sunset" v={sun.sunset ? t2(sun.sunset, tz) : "none today"} />
        <Row k="Civil dusk" v={sun.civilDusk ? t2(sun.civilDusk, tz) : "—"} />
        <Row k="Astronomical dusk" v={sun.astronomicalDusk ? t2(sun.astronomicalDusk, tz) : "—"} />
      </dl>
      <p className="mt-2 text-xs leading-relaxed text-ink-4">
        Satellites are easiest to see from about an hour after sunset to an hour before sunrise, when your sky is dark but they're still high enough to catch sunlight.
      </p>

      <H>Moon</H>
      <dl>
        <Row k="Phase" v={`${moon.phaseName} · ${Math.round(moon.illumination * 100)}% lit`} />
        <Row k="Position" v={moon.elevation > 0 ? `${moon.elevation.toFixed(0)}° up, ${compass16(moon.azimuth)}` : "Below the horizon"} />
      </dl>
      {moon.elevation > 0 && moon.illumination > 0.6 && <p className="mt-1 text-xs text-ink-4">A bright Moon washes out faint objects; the brightest satellites are still easy.</p>}

      <H>Clouds · next 12 hours</H>
      {info?.ok && info.clouds.size ? (
        <>
          <div className="flex h-16 items-end gap-0.5" aria-label="Hourly cloud cover">
            {hours.map((h) => {
              const c = cloudAt(info, h);
              return (
                <div key={h} className="flex flex-1 flex-col items-center justify-end" title={`${t2(h, tz)}: ${c == null ? "no data" : `${Math.round(c)}% cloud`}`}>
                  <div className="w-full bg-ink-3/60" style={{ height: `${Math.max(2, c ?? 0)}%` }} />
                </div>
              );
            })}
          </div>
          <div className="mt-1 flex justify-between font-mono text-[9px] text-ink-4">
            <span>{t2(hours[0], tz)}</span>
            <span>{t2(hours[hours.length - 1], tz)}</span>
          </div>
          <p className="mt-1 text-[10px] text-ink-4">
            Forecast by <a href="https://open-meteo.com" target="_blank" rel="noopener noreferrer" className="underline">Open-Meteo</a>. Taller bar = more cloud.
          </p>
        </>
      ) : (
        <p className="text-sm text-ink-3">{info ? "Cloud forecast unavailable right now." : "Loading forecast…"}</p>
      )}

      <H>Best chances to look up</H>
      {visible.length ? (
        <ul>
          {visible.slice(0, 5).map((p) => {
            const c = cloudAt(info, p.max.t);
            return (
              <li key={p.id} className="border-b border-line py-2 text-sm">
                <button type="button" onClick={() => onWatch(p)} className="w-full text-left hover:text-accent">
                  <span className="text-ink">{nameOf(p.norad)}</span>{" "}
                  <span className="text-ink-3">
                    {day(p.max.t, tz)} {t2(p.max.t, tz)}, {Math.round(p.max.elevation)}° {compass16(p.max.azimuth)}
                    {c != null && ` · ${Math.round(c)}% cloud`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-ink-3">{passes ? "No naked-eye passes predicted in the next 24 hours." : "Predicting…"}</p>
      )}
    </div>
  );
}
