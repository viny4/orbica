// Every catalogued object above an observer's horizon at one instant.
//
// One SGP4 propagation per object, then topocentric look angles (WGS84
// observer, satellite.js ecfToLookAngles). ~16,000 objects take a few tens of
// milliseconds, so the page recomputes this about once a second rather than
// every frame; the selected satellite is propagated per frame separately.

import { propagate, gstime, eciToEcf, ecfToLookAngles, eciToGeodetic, degreesLat, degreesLong, type SatRec } from "satellite.js";
import type { Observer } from "./types";

const DEG = 180 / Math.PI;

export interface AboveDot {
  norad: number;
  lat: number;
  lng: number;
  altKm: number;
  azimuth: number;
  elevation: number;
  rangeKm: number;
}

export function aboveHorizon(entries: { norad: number; rec: SatRec }[], obs: Observer, t: number, minElevation = 0): AboveDot[] {
  const when = new Date(t);
  const gmst = gstime(when);
  const site = { latitude: obs.lat / DEG, longitude: obs.lng / DEG, height: obs.heightKm };
  const out: AboveDot[] = [];
  for (const { norad, rec } of entries) {
    const pv = propagate(rec, when);
    const pos = pv?.position;
    if (!pos || typeof pos === "boolean") continue;
    const look = ecfToLookAngles(site, eciToEcf(pos, gmst));
    const el = look.elevation * DEG;
    if (el < minElevation || !Number.isFinite(el)) continue;
    const geo = eciToGeodetic(pos, gmst);
    out.push({
      norad,
      lat: degreesLat(geo.latitude),
      lng: degreesLong(geo.longitude),
      altKm: geo.height,
      azimuth: ((look.azimuth * DEG) % 360 + 360) % 360,
      elevation: el,
      rangeKm: look.rangeSat,
    });
  }
  return out;
}

/** International designator from TLE line 1 ("98067A" → "1998-067A"). */
export function intlDesignator(l1: string): string | null {
  const raw = l1.slice(9, 17).trim();
  const m = raw.match(/^(\d{2})(\d{3})([A-Z]{1,3})$/);
  if (!m) return null;
  const yy = Number(m[1]);
  return `${yy < 57 ? 2000 + yy : 1900 + yy}-${m[2]}${m[3]}`;
}

/** Orbital period in minutes from the SGP4 mean motion (rad/min). */
export const periodMin = (rec: SatRec) => (2 * Math.PI) / rec.no;
export const inclinationDeg = (rec: SatRec) => rec.inclo * DEG;
