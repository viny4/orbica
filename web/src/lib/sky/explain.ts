// Plain-language answers for Your Sky, built only from computed geometry:
// is a satellite approaching or moving away, when is it closest, and why a
// pass can or can't be seen with the naked eye.

import type { SatRec } from "satellite.js";
import { look } from "./observe";
import type { Look, Observer, Pass } from "./types";

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
export const compass16 = (az: number) => COMPASS[Math.round((((az % 360) + 360) % 360) / 22.5) % 16];

export type Motion = "approaching" | "overhead" | "receding";

export interface Closest {
  /** Time of minimum range (closest approach) nearest to t, forward if approaching, backward if receding. */
  t: number;
  rangeKm: number;
  elevation: number;
}

/**
 * The closest approach around time t: if the satellite is approaching (range
 * shrinking) search forward, otherwise backward, up to `horizonMin` minutes,
 * for the instant the range-rate changes sign; refined by bisection to ~1 s.
 */
export function closestApproach(rec: SatRec, obs: Observer, t: number, horizonMin = 120): Closest | null {
  const here = look(rec, obs, t);
  if (!here) return null;
  const dir = here.rangeRateKmS < 0 ? 1 : -1;
  const step = 20_000 * dir;
  let a = t;
  let la: Look = here;
  for (let i = 0; i < (horizonMin * 60_000) / Math.abs(step); i++) {
    const b = a + step;
    const lb = look(rec, obs, b);
    if (!lb) return null;
    // forward: rate goes − → +; backward: rate goes + → − (reading time in reverse)
    const crossed = dir > 0 ? la.rangeRateKmS < 0 && lb.rangeRateKmS >= 0 : la.rangeRateKmS > 0 && lb.rangeRateKmS <= 0;
    if (crossed) {
      let lo = Math.min(a, b);
      let hi = Math.max(a, b);
      for (let k = 0; k < 20 && hi - lo > 1000; k++) {
        const mid = (lo + hi) / 2;
        const lm = look(rec, obs, mid);
        if (!lm) break;
        if (lm.rangeRateKmS < 0) lo = mid;
        else hi = mid;
      }
      const tc = (lo + hi) / 2;
      const lc = look(rec, obs, tc);
      return lc ? { t: tc, rangeKm: lc.rangeKm, elevation: lc.elevation } : null;
    }
    a = b;
    la = lb;
  }
  return null;
}

/** Approaching, passing over (within a minute of closest approach) or moving away. */
export function motionOf(l: Look, closest: Closest | null, t: number): Motion {
  if (closest && Math.abs(closest.t - t) < 60_000) return "overhead";
  return l.rangeRateKmS < 0 ? "approaching" : "receding";
}

export function motionLabel(m: Motion, aboveHorizon: boolean): string {
  if (m === "overhead") return aboveHorizon ? "Passing over now" : "Closest now (below your horizon)";
  if (m === "approaching") return aboveHorizon ? "Approaching" : "Approaching (below your horizon)";
  return aboveHorizon ? "Moving away" : "Moving away (below your horizon)";
}

/** "in 4 min", "12 min ago", "in 2 h 5 min". */
export function inTime(ms: number): string {
  const future = ms >= 0;
  const m = Math.round(Math.abs(ms) / 60_000);
  const txt = m < 1 ? "under a minute" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
  return future ? `in ${txt}` : `${txt} ago`;
}

/** How high a pass climbs, in words. */
export function heightWords(maxEl: number): string {
  if (maxEl >= 80) return "straight overhead";
  if (maxEl >= 60) return "high overhead";
  if (maxEl >= 30) return "well up in the sky";
  if (maxEl >= 10) return "low in the sky";
  return "skimming the horizon";
}

/** Why a pass can or can't be seen, with the clouds if known. */
export function visibilityExplanation(p: Pass, cloudPct: number | null): string {
  let s: string;
  switch (p.visibility) {
    case "visible":
      s = `Sunlit against a dark sky and ${heightWords(p.max.elevation)} (${Math.round(p.max.elevation)}°)`;
      s += p.magnitude != null ? `, about magnitude ${p.magnitude.toFixed(1)}${p.magnitude < 0 ? " — brighter than almost every star" : p.magnitude < 2 ? " — as bright as the brightest stars" : ""}.` : ".";
      break;
    case "daylight":
      s = `The sky is too bright: the Sun is ${p.sunElevation >= 0 ? `${Math.round(p.sunElevation)}° up` : `only ${Math.abs(Math.round(p.sunElevation))}° below the horizon`} then. Satellites only show up after dusk or before dawn.`;
      break;
    case "eclipsed":
      s = "It crosses your sky inside Earth's shadow, so there's no sunlight for it to reflect.";
      break;
    case "low":
      s = `It never climbs above 10° (highest ${Math.round(p.max.elevation)}°), where haze, buildings and trees usually hide it.`;
      break;
    case "faint":
      s =
        p.magnitude != null
          ? `Sunlit against a dark sky, but about magnitude ${p.magnitude.toFixed(1)}: too faint for the naked eye in most skies.`
          : "Sunlit against a dark sky, but its brightness isn't catalogued, so we can't promise it's visible; binoculars help.";
      break;
  }
  if (p.visibility === "visible" && cloudPct != null) {
    if (cloudPct >= 75) s += ` The forecast is ${Math.round(cloudPct)}% cloud, so it will likely be hidden.`;
    else if (cloudPct >= 40) s += ` The forecast is ${Math.round(cloudPct)}% cloud: you may catch it between clouds.`;
    else s += ` Forecast ${Math.round(cloudPct)}% cloud: a good chance.`;
  }
  return s;
}

/** Keep a ground track continuous across the antimeridian (lng may leave ±180). */
export function unwrapTrack(pts: { lat: number; lng: number }[], startNear: number): [number, number][] {
  const out: [number, number][] = [];
  let prev = startNear;
  for (const p of pts) {
    let x = p.lng;
    while (x - prev > 180) x -= 360;
    while (x - prev < -180) x += 360;
    out.push([x, p.lat]);
    prev = x;
  }
  return out;
}
