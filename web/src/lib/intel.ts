// Shared vocabulary for the Space Intelligence pages: how the computed rows are
// banded, and how each number is put into plain words. The thresholds mirror
// the jobs that produce the data (services/intel/src/conjunctions.py,
// reentry.py, spaceweather.py), so change them together.

import type { Conjunction, Reentry, SpaceEvent, SpaceWeather } from "./api";

/** The conjunction screen: HORIZON_HOURS, STEP_SECONDS, THRESHOLD_KM, KEEP. */
export const SCREEN = { hours: 3, stepSeconds: 30, thresholdKm: 10, keep: 80 } as const;

/** api_reentries returns at most this many rows, lowest perigee first. */
export const REENTRY_LIMIT = 120;

/** The intel jobs run every 6 hours; past this a snapshot has missed a refresh. */
export const STALE_AFTER_MS = 12 * 3_600_000;

export type Tone = "success" | "warning" | "danger" | "muted";

// ── Time ─────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const utc = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o });
const DATE_TIME = utc({ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const TIME = utc({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DAY = utc({ month: "short", day: "numeric" });
const MONTH = utc({ month: "short", year: "numeric" });

function toDate(iso?: string | null): Date | null {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? null : new Date(t);
}

/** "Oct 25, 11:04 UTC" */
export function fmtUtc(iso?: string | null): string {
  const d = toDate(iso);
  return d ? `${DATE_TIME.format(d)} UTC` : "";
}

/** "11:04" (UTC) */
export function fmtUtcTime(iso?: string | null): string {
  const d = toDate(iso);
  return d ? TIME.format(d) : "";
}

/** "Oct 25" (UTC) */
export function fmtUtcDay(iso?: string | null): string {
  const d = toDate(iso);
  return d ? DAY.format(d) : "";
}

/** "in 40 min" / "3h ago" / "6d ago": coarse, always shown beside an absolute time. */
export function relative(iso: string, now: number): string {
  const diff = Date.parse(iso) - now;
  const s = Math.abs(diff) / 1000;
  if (s < 90) return diff > 0 ? "in a minute" : "just now";
  // Whole days, so passes an hour apart don't read "5d" and "6d".
  const unit = s < 5_400 ? `${Math.round(s / 60)} min` : s < 129_600 ? `${Math.round(s / 3_600)}h` : `${Math.floor(s / 86_400)}d`;
  return diff > 0 ? `in ${unit}` : `${unit} ago`;
}

/** "14 hours" / "6 days": how old a snapshot is. */
export function ageText(ms: number): string {
  const h = Math.max(1, Math.round(ms / 3_600_000));
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"}`;
  return `${Math.floor(h / 24)} days`;
}

/**
 * When the intel jobs last ran. The space-weather reading and the reentry
 * alerts are written in the same pass, so the newest of them dates the whole
 * snapshot (the API doesn't expose the other rows' own computed_at).
 */
export function snapshotAt(weather: SpaceWeather | null, events: SpaceEvent[]): string | null {
  const times = [weather?.captured_at, ...events.filter((e) => e.kind === "reentry").map((e) => e.occurred_at)]
    .map((t) => (t ? Date.parse(t) : NaN))
    .filter((t) => !Number.isNaN(t));
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

// ── Space weather ────────────────────────────────────────────────────────────

export interface KpLevel {
  label: string;
  /** NOAA's geomagnetic storm scale, G1–G5; null below storm level. */
  scale: string | null;
  tone: Tone;
  /** What this level means for satellites. */
  meaning: string;
}

const KP_LEVELS: [number, KpLevel][] = [
  [9, { label: "Extreme storm", scale: "G5", tone: "danger", meaning: "An extreme storm. Satellite tracking, navigation and radio are disrupted worldwide, and low satellites lose height fast." }],
  [8, { label: "Severe storm", scale: "G4", tone: "danger", meaning: "A severe storm. The upper atmosphere heats sharply, low satellites sink faster and tracking some objects becomes difficult." }],
  [7, { label: "Strong storm", scale: "G3", tone: "danger", meaning: "A strong storm. Low satellites lose height faster and may need corrections, and GPS and radio can be disrupted." }],
  [6, { label: "Moderate storm", scale: "G2", tone: "danger", meaning: "A moderate storm. Satellites in low orbit feel noticeably more drag, and auroras reach lower latitudes than usual." }],
  [5, { label: "Minor storm", scale: "G1", tone: "danger", meaning: "A minor storm. The upper atmosphere warms and swells a little, adding drag in low orbit. Auroras may show at high latitudes." }],
  [4, { label: "Active", scale: null, tone: "warning", meaning: "Earth's magnetic field is stirred up, one step short of a storm. Drag on satellites is still close to normal." }],
  [3, { label: "Unsettled", scale: null, tone: "success", meaning: "A little restless but well below storm level. Nothing unusual for satellites." }],
  [0, { label: "Quiet", scale: null, tone: "success", meaning: "The Sun is calm and the upper atmosphere is settled, so satellites in low orbit feel normal drag." }],
];

export function kpLevel(kp: number): KpLevel {
  return (KP_LEVELS.find(([min]) => kp >= min) ?? KP_LEVELS[KP_LEVELS.length - 1])[1];
}

/** Meter zones: calm below 4, active at 4, a storm from 5. */
export const kpZone = (kp: number): Tone => (kp >= 5 ? "danger" : kp >= 4 ? "warning" : "success");

export interface WindLevel {
  label: string;
  tone: Tone;
  meaning: string;
}

export function windLevel(kms: number): WindLevel {
  if (kms >= 700) return { label: "Fast", tone: "danger", meaning: "A fast stream, the kind that often stirs up geomagnetic storms." };
  if (kms >= 500) return { label: "Elevated", tone: "warning", meaning: "Faster than the usual breeze, so activity can pick up." };
  return { label: "Calm", tone: "success", meaning: "A slow, steady breeze, typical of a quiet Sun." };
}

const AU_KM = 149_597_871;

/** Days the solar wind takes to travel from the Sun to Earth at this speed. */
export const sunToEarthDays = (kms: number) => AU_KM / kms / 86_400;

export interface StormDay {
  /** First alert of the day, for display. */
  iso: string;
  g: number;
  label: string;
  alerts: number;
}

/** Storm alerts grouped by UTC day with the day's strongest level, newest first. */
export function stormDays(events: SpaceEvent[]): StormDay[] {
  const days = new Map<string, StormDay>();
  for (const e of events) {
    // Titles read "Geomagnetic storm — Kp 6 (Storm G2 (moderate))".
    const m = e.kind === "storm" ? /G([1-5])\s*\((\w+)\)/.exec(e.title) : null;
    const d = toDate(e.occurred_at);
    if (!m || !d) continue;
    const key = d.toISOString().slice(0, 10);
    const g = Number(m[1]);
    const day = days.get(key);
    if (!day) days.set(key, { iso: e.occurred_at, g, label: m[2], alerts: 1 });
    else {
      day.alerts += 1;
      if (g > day.g) Object.assign(day, { g, label: m[2] });
    }
  }
  return [...days.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([, d]) => d);
}

// ── Reentry ──────────────────────────────────────────────────────────────────

export interface ReentryBand {
  key: Reentry["status"];
  label: string;
  range: string;
  outlook: string;
  tone: Tone;
}

// reentry.py classify(): imminent < 180 km ≤ decaying < 300 km ≤ low < 400 km.
export const REENTRY_BANDS: ReentryBand[] = [
  { key: "imminent", label: "Final days", range: "below 180 km", outlook: "days left in orbit", tone: "danger" },
  { key: "decaying", label: "Sinking", range: "180–300 km", outlook: "weeks to a few months left", tone: "warning" },
  { key: "low", label: "Low orbit", range: "300–400 km", outlook: "months to a couple of years left", tone: "muted" },
];

export const reentryBand = (status: string) => REENTRY_BANDS.find((b) => b.key === status) ?? REENTRY_BANDS[2];

/** When the rough lifetime estimate puts the reentry: "~Oct 28", or "~Feb 2027" for distant ones. */
export function expectedReentry(estDays: number | null | undefined, from: string | null): { iso: string; label: string } | null {
  const start = toDate(from);
  if (estDays == null || !start) return null;
  const d = new Date(start.getTime() + Number(estDays) * DAY_MS);
  return { iso: d.toISOString(), label: `~${(Number(estDays) < 45 ? DAY : MONTH).format(d)}` };
}

/** "~3 days", "~5 weeks", "~4 months" */
export function lifetime(days: number): string {
  if (days < 1.5) return "~1 day";
  if (days < 14) return `~${Math.round(days)} days`;
  if (days < 60) return `~${Math.round(days / 7)} weeks`;
  if (days < 548) return `~${Math.round(days / 30.4)} months`;
  return `~${(days / 365).toFixed(1)} years`;
}

/** A stretched orbit only grazes the air near perigee, so it tends to outlast the estimate. */
export const isStretched = (r: Reentry) => Number(r.apogee_km) - Number(r.perigee_km) > 100;

// ── Close approaches ─────────────────────────────────────────────────────────

export const MISS_BANDS = [
  { maxKm: 1, label: "Under 1 km" },
  { maxKm: 2, label: "1–2 km" },
  { maxKm: 5, label: "2–5 km" },
  { maxKm: Infinity, label: "5–10 km" },
] as const;

export const missBand = (km: number) => MISS_BANDS.find((b) => km < b.maxKm) ?? MISS_BANDS[MISS_BANDS.length - 1];

/** Typical orbital speed in low Earth orbit, km/s. */
export const LEO_KMS = 7.6;

/** Relative speeds that split the approach geometries: paths ~30° and ~120° apart. */
export const OVERTAKE_KMS = 4;
export const HEAD_ON_KMS = 13;

export interface Geometry {
  label: "Overtaking" | "Crossing" | "Near head-on";
  /** Approximate angle between the two paths, degrees. */
  angle: number;
  meaning: string;
}

/**
 * What a relative speed says about how two paths meet. Objects at the same
 * height move at about the same speed v, so |v₁ − v₂| = 2v·sin(θ/2) gives the
 * angle θ between their paths.
 */
export function geometry(relKms: number): Geometry {
  const angle = Math.round((2 * Math.asin(Math.min(1, relKms / (2 * LEO_KMS))) * 180) / Math.PI);
  if (relKms < OVERTAKE_KMS) return { label: "Overtaking", angle, meaning: "almost parallel paths, one drifting past the other" };
  if (relKms > HEAD_ON_KMS) return { label: "Near head-on", angle, meaning: "flying almost straight at each other" };
  return { label: "Crossing", angle, meaning: "paths crossing at an angle" };
}

/** "527 m" below a kilometre, else "2.62 km". */
export function fmtMiss(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(2)} km`;
}

/** A sense of scale for a miss distance (a football field is ~100 m). */
export function missScale(km: number): string {
  const fields = Math.round(km * 10);
  return fields <= 1 ? "about the length of a football field" : `about ${fields} football fields`;
}

/** 2.26 km/s → "8,136 km/h" */
export const kmh = (kms: number) => `${Math.round(kms * 3_600).toLocaleString("en-US")} km/h`;

export const isStarlink = (name: string) => /^STARLINK/i.test(name);

/** The span of closest-approach times the screen found passes in. */
export function screenWindow(items: Conjunction[]): { from: string; to: string } | null {
  const t = items.map((c) => Date.parse(c.tca)).filter((n) => !Number.isNaN(n));
  if (!t.length) return null;
  return { from: new Date(Math.min(...t)).toISOString(), to: new Date(Math.max(...t)).toISOString() };
}
