// What a pass means for being photographed, Watched-style (github.com/dev-Armaan/satellites, MIT):
//   image     a real picture of the place from this pass exists (archive match or daily mosaic)
//   likely    an imager whose strip covered the place, in usable light
//   could     a pointable sensor (radar, high-res optical) that could have aimed at it
//   overhead  a crewed station high in the sky, or an uncatalogued object straight overhead
// null: a pass that says nothing about being photographed.

import { SKY_CATALOG, type SkySat } from "./catalog";
import type { Pass } from "./types";

export type PassCategory = "image" | "likely" | "could" | "overhead";
export const CATEGORIES: PassCategory[] = ["image", "likely", "could", "overhead"];
export const CATEGORY_LABEL: Record<PassCategory, string> = { image: "Image", likely: "Likely", could: "Could", overhead: "Overhead" };
export const CATEGORY_GLYPH: Record<PassCategory, string> = { image: "◆", likely: "◇", could: "□", overhead: "+" };
export const CATEGORY_HINT: Record<PassCategory, string> = {
  image: "A real picture of the place from this pass exists",
  likely: "An imager's strip covered the place in usable light",
  could: "A pointable sensor could have aimed at the place",
  overhead: "Passed high overhead",
};

const R = 6371;
/** Sun this high (degrees) for an optical camera to record the ground. */
const DAY_SUN = 5;
/** Steepest tilt a pointable sensor uses (field of regard). */
const MAX_TILT_DEG = 40;

const BY_NORAD = new Map<number, SkySat>(SKY_CATALOG.map((s) => [s.norad, s]));

/** Ground distance (km) from the place to the sub-satellite point at culmination,
 *  exact from range and elevation: range·cos(el) = (R+h)·sin θ, R + range·sin(el) = (R+h)·cos θ. */
export function groundKmAtMax(p: Pass): number {
  const el = (p.max.elevation * Math.PI) / 180;
  return R * Math.atan2(p.max.rangeKm * Math.cos(el), R + p.max.rangeKm * Math.sin(el));
}

/** Camera tilt (degrees off straight down) needed to see the place at culmination. */
export function tiltAtMax(p: Pass): number {
  return 90 - p.max.elevation - (groundKmAtMax(p) / R) * (180 / Math.PI);
}

export function passCategory(p: Pass, opts: { hasImage: (p: Pass) => boolean; now: number }): PassCategory | null {
  const sat = BY_NORAD.get(p.norad);
  if (!sat) return p.overhead ? "overhead" : null;
  if (sat.kind === "station") return p.max.elevation >= 10 ? "overhead" : null;
  const inSwath = sat.swathKm != null && groundKmAtMax(p) <= sat.swathKm / 2;
  const day = p.sunElevation >= DAY_SUN;
  const canRecord = sat.kind === "optical" ? day : true; // radar and weather (IR) work at night
  if (inSwath && canRecord && p.max.t <= opts.now && opts.hasImage(p)) return "image";
  if (inSwath && canRecord && (sat.kind === "optical" || sat.kind === "weather")) return "likely";
  if ((inSwath || tiltAtMax(p) <= MAX_TILT_DEG) && canRecord && (sat.kind === "radar" || (sat.pixelM ?? 99) <= 3)) return "could";
  return null; // an imager that couldn't record the place says nothing about being photographed
}
