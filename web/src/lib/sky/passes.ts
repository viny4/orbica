// Pass engine for "Your sky": when did (and will) each catalogued satellite
// come closest to a place, and what could it see from there?
//
// For every satellite we step its orbit (SGP4) across the window, track the
// great-circle distance from its ground point to the place, and keep each
// local minimum: that's one pass. The minimum is then refined to the second.
// From the geometry at closest approach we derive:
//   - ground distance between the place and the track
//   - off-nadir angle: how far sideways the camera had to look
//   - elevation: how high the satellite stood in the place's sky
//   - whether the place fell inside the instrument's swath
//   - the Sun at the place (photos need daylight) and, for stations, whether
//     the station was sunlit against a dark sky: visible to the naked eye.

import { propagate, gstime, eciToGeodetic, degreesLat, degreesLong, type SatRec } from "satellite.js";
import { SKY_CATALOG, type SkySat } from "./catalog";
import { centralAngleDeg, lightAt, subSolarPoint, sunElevation, type Light } from "./sun";

export const EARTH_RADIUS_KM = 6371;
const RAD = Math.PI / 180;

export interface Place {
  lat: number;
  lng: number;
  name: string;
}

export interface SubPoint {
  t: number; // epoch ms
  lat: number;
  lng: number;
  altKm: number;
}

export interface Pass {
  id: string; // `${norad}-${unix seconds of closest approach}` (stable, shareable)
  sat: SkySat;
  t: number; // closest approach, epoch ms
  subLat: number; // satellite's ground point at closest approach
  subLng: number;
  azimuthDeg: number; // compass direction from the place towards that ground point
  distKm: number; // ground distance from the place to the satellite's ground point
  altKm: number;
  offNadirDeg: number; // camera tilt needed to see the place
  elevationDeg: number; // satellite height in the place's sky (negative: below horizon)
  inView: boolean; // imagers: place inside the swath; stations: above 10° elevation
  sunElevDeg: number; // Sun at the place at that moment
  light: Light;
  imaged: boolean; // inView and the instrument could actually record it (daylight, unless radar/weather)
  nakedEye: boolean; // stations only: sunlit satellite, dark sky, high enough
}

/** Where a satellite is at one instant (null if SGP4 can't propagate it). */
export function subPoint(rec: SatRec, t: number): SubPoint | null {
  const when = new Date(t);
  const pv = propagate(rec, when);
  if (!pv || !pv.position || typeof pv.position === "boolean") return null;
  const geo = eciToGeodetic(pv.position, gstime(when));
  return { t, lat: degreesLat(geo.latitude), lng: degreesLong(geo.longitude), altKm: geo.height };
}

/** Off-nadir angle (deg) to a target `gammaDeg` of arc away, from altitude h. */
export function offNadirDeg(gammaDeg: number, altKm: number): number {
  const g = gammaDeg * RAD;
  const k = (EARTH_RADIUS_KM + altKm) / EARTH_RADIUS_KM;
  return Math.atan2(Math.sin(g), k - Math.cos(g)) / RAD;
}

/** Elevation (deg) of a satellite seen from the ground, `gammaDeg` of arc away. */
export function elevationDeg(gammaDeg: number, altKm: number): number {
  const g = gammaDeg * RAD;
  const ratio = EARTH_RADIUS_KM / (EARTH_RADIUS_KM + altKm);
  return Math.atan2(Math.cos(g) - ratio, Math.sin(g)) / RAD;
}

/** Is the satellite in Earth's shadow? (cylindrical shadow model) */
export function inEarthShadow(p: SubPoint): boolean {
  const s = subSolarPoint(new Date(p.t));
  const sun = unit(s.lat, s.lng);
  const r = EARTH_RADIUS_KM + p.altKm;
  const sat = unit(p.lat, p.lng).map((c) => c * r) as [number, number, number];
  const along = sat[0] * sun[0] + sat[1] * sun[1] + sat[2] * sun[2];
  if (along > 0) return false; // on the day side
  const perp = Math.hypot(sat[0] - along * sun[0], sat[1] - along * sun[1], sat[2] - along * sun[2]);
  return perp < EARTH_RADIUS_KM;
}

function unit(lat: number, lng: number): [number, number, number] {
  const la = lat * RAD;
  const lo = lng * RAD;
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
}

const STEP_MS = 20_000;
const MIN_STATION_ELEV = 10;

function describe(sat: SkySat, place: Place, p: SubPoint): Pass {
  const gamma = centralAngleDeg(place.lat, place.lng, p.lat, p.lng);
  const distKm = gamma * RAD * EARTH_RADIUS_KM;
  const elev = elevationDeg(gamma, p.altKm);
  const sunEl = sunElevation(place.lat, place.lng, new Date(p.t));
  const light = lightAt(sunEl);
  const inView = sat.kind === "station" ? elev >= MIN_STATION_ELEV : distKm <= (sat.swathKm ?? 0) / 2;
  const imaged =
    inView && sat.kind !== "station" && (sat.kind === "optical" ? light === "day" : true);
  const nakedEye = sat.kind === "station" && inView && light === "night" && !inEarthShadow(p);
  return {
    id: `${sat.norad}-${Math.round(p.t / 1000)}`,
    sat,
    t: p.t,
    subLat: p.lat,
    subLng: p.lng,
    azimuthDeg: bearing(place.lat, place.lng, p.lat, p.lng),
    distKm,
    altKm: p.altKm,
    offNadirDeg: offNadirDeg(gamma, p.altKm),
    elevationDeg: elev,
    inView,
    sunElevDeg: sunEl,
    light,
    imaged,
    nakedEye,
  };
}

/** Every pass in [from, to] for the catalogued satellites whose TLEs we hold. */
export function findPasses(recs: Map<number, SatRec>, place: Place, from: number, to: number, only?: number[]): Pass[] {
  const out: Pass[] = [];
  for (const sat of SKY_CATALOG) {
    if (only && !only.includes(sat.norad)) continue;
    const rec = recs.get(sat.norad);
    if (!rec) continue;

    let prev2 = Infinity;
    let prev1 = Infinity;
    let prev1T = 0;
    for (let t = from; t <= to; t += STEP_MS) {
      const p = subPoint(rec, t);
      if (!p) continue;
      const d = centralAngleDeg(place.lat, place.lng, p.lat, p.lng);
      // prev1 is a local minimum: the closest point of one pass.
      if (prev1 < prev2 && prev1 <= d && prev1 < 40) {
        const best = refine(rec, place, prev1T);
        if (best) {
          const pass = describe(sat, place, best);
          if (pass.inView) out.push(pass);
        }
      }
      prev2 = prev1;
      prev1 = d;
      prev1T = t;
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Closest approach to the second, searching ±STEP around a coarse minimum. */
function refine(rec: SatRec, place: Place, around: number): SubPoint | null {
  let best: SubPoint | null = null;
  let bestD = Infinity;
  for (let t = around - STEP_MS; t <= around + STEP_MS; t += 1000) {
    const p = subPoint(rec, t);
    if (!p) continue;
    const d = centralAngleDeg(place.lat, place.lng, p.lat, p.lng);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/** Ground track ±`minutes` around an instant, for drawing a pass. */
export function trackAround(rec: SatRec, t: number, minutes = 10, stepS = 15): SubPoint[] {
  const pts: SubPoint[] = [];
  for (let dt = -minutes * 60_000; dt <= minutes * 60_000; dt += stepS * 1000) {
    const p = subPoint(rec, t + dt);
    if (p) pts.push(p);
  }
  return pts;
}

/** Point `distKm` from (lat, lng) along compass `bearingDeg`. */
export function destination(lat: number, lng: number, bearingDeg: number, distKm: number): { lat: number; lng: number } {
  const d = distKm / EARTH_RADIUS_KM;
  const b = bearingDeg * RAD;
  const p1 = lat * RAD;
  const l1 = lng * RAD;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 / RAD, lng: ((l2 / RAD + 540) % 360) - 180 };
}

export function bearing(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p1 = lat1 * RAD;
  const p2 = lat2 * RAD;
  const dl = (lng2 - lng1) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) / RAD) + 360) % 360;
}

/** Left and right edges of the swath along a track. */
export function swathEdges(track: SubPoint[], swathKm: number): { left: SubPoint[]; right: SubPoint[] } {
  const left: SubPoint[] = [];
  const right: SubPoint[] = [];
  for (let i = 0; i < track.length; i++) {
    const a = track[Math.max(0, i - 1)];
    const b = track[Math.min(track.length - 1, i + 1)];
    const heading = bearing(a.lat, a.lng, b.lat, b.lng);
    const p = track[i];
    const l = destination(p.lat, p.lng, heading - 90, swathKm / 2);
    const r = destination(p.lat, p.lng, heading + 90, swathKm / 2);
    left.push({ ...p, lat: l.lat, lng: l.lng, altKm: 0 });
    right.push({ ...p, lat: r.lat, lng: r.lng, altKm: 0 });
  }
  return { left, right };
}

/** Compass point for a bearing, e.g. 300 → "NW". */
export function compass(deg: number): string {
  const pts = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return pts[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}
