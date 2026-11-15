// Satellite-to-place intelligence, computed from predicted passes: how often a
// satellite crosses a place's sky, when it last did and next will, and the real
// intervals between passes, which are NOT one orbital period: Earth turns under
// the orbit, so each lap lands further west and the track only swings back
// within range of a place now and then.
//
// Passes before "now" are reconstructed from the current orbital elements
// (calculated, not observed); their accuracy falls the further they are from
// the elements' epoch. The UI says so wherever they appear.

import type { Pass } from "./types";

const DAY = 86_400_000;
const SIDEREAL_DAY_MIN = 1436.068;

export const passDuration = (p: Pass): number | null => (p.rise && p.set ? p.set.t - p.rise.t : null);

export interface Intel {
  /** Passes reaching at least `minElevation`, chronological. */
  passes: Pass[];
  past: Pass[];
  future: Pass[];
  last: Pass | null;
  /** First pass whose peak is still ahead (may already have risen). */
  next: Pass | null;
  nextOverhead: Pass | null;
  nextVisible: Pass | null;
  /** Highest pass in the next 7 days. */
  highestNext: Pass | null;
  count: { past24h: number; past7d: number; past30d: number; next24h: number; next7d: number };
  /** Minutes between successive passes (peak to peak). */
  gapsMin: number[];
  /** The latest gaps before now, newest first. */
  recentGapsMin: number[];
  meanGapMin: number | null;
  medianGapMin: number | null;
  minGapMin: number | null;
  maxGapMin: number | null;
  /** Passes per 24 h relative to t: offset −1 = the 24 h before t, 0 = the 24 h after. */
  perDay: { offset: number; count: number }[];
}

export function passIntel(all: Pass[], t: number, minElevation = 10, days = 7): Intel {
  const passes = all.filter((p) => p.max.elevation >= minElevation).sort((a, b) => a.max.t - b.max.t);
  const past = passes.filter((p) => p.max.t <= t);
  const future = passes.filter((p) => p.max.t > t);
  const n = (a: number, b: number) => passes.filter((p) => p.max.t > a && p.max.t <= b).length;
  const gaps: number[] = [];
  for (let i = 1; i < passes.length; i++) gaps.push((passes[i].max.t - passes[i - 1].max.t) / 60_000);
  const pastGaps: number[] = [];
  for (let i = 1; i < past.length; i++) pastGaps.push((past[i].max.t - past[i - 1].max.t) / 60_000);
  const sorted = [...gaps].sort((a, b) => a - b);
  const week = future.filter((p) => p.max.t <= t + 7 * DAY);
  const perDay: { offset: number; count: number }[] = [];
  for (let k = -days; k < days; k++) perDay.push({ offset: k, count: n(t + k * DAY, t + (k + 1) * DAY) });
  return {
    passes,
    past,
    future,
    last: past[past.length - 1] ?? null,
    next: future[0] ?? null,
    nextOverhead: future.find((p) => p.overhead) ?? null,
    nextVisible: future.find((p) => p.visibility === "visible") ?? null,
    highestNext: week.reduce<Pass | null>((b, p) => (!b || p.max.elevation > b.max.elevation ? p : b), null),
    count: { past24h: n(t - DAY, t), past7d: n(t - 7 * DAY, t), past30d: n(t - 30 * DAY, t), next24h: n(t, t + DAY), next7d: n(t, t + 7 * DAY) },
    gapsMin: gaps,
    recentGapsMin: pastGaps.slice(-4).reverse(),
    meanGapMin: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null,
    medianGapMin: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
    minGapMin: sorted.length ? sorted[0] : null,
    maxGapMin: sorted.length ? sorted[sorted.length - 1] : null,
    perDay,
  };
}

/** 754 000 → "12m 34s"; 3 h 5 min → "3h 05m"; 2 d 4 h → "2d 4h". */
export function countdown(ms: number): string {
  if (ms <= 0) return "now";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}

/** Minutes → "42 min" / "1 h 37 min" / "2 d 3 h". */
export function span(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
  return `${Math.floor(m / 1440)} d ${Math.round((m % 1440) / 60)} h`;
}

/** Why a satellite doesn't come back after one orbital period, in numbers. */
export function revisitExplanation(periodMin: number, meanGapMin: number | null, lat: number, place: string): string {
  const shiftDeg = (360 * periodMin) / SIDEREAL_DAY_MIN;
  const shiftKm = shiftDeg * 111.32 * Math.cos((lat * Math.PI) / 180);
  let s = `One orbit takes ${periodMin.toFixed(1)} min, but Earth turns ${shiftDeg.toFixed(1)}° beneath it on every lap, so each track lands about ${Math.round(shiftKm).toLocaleString()} km further west at ${place}'s latitude.`;
  if (meanGapMin != null) s += ` That's why it only swings back within range every ${span(meanGapMin)} on average, not every ${Math.round(periodMin)} min.`;
  return s;
}
