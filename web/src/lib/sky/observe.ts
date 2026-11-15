// Observation engine for "Your Sky": where a satellite stands in the
// observer's sky, when it rises / culminates / sets, whether it can be seen
// with the naked eye, plus the Sun's and Moon's state for the same place.
//
// Pure functions only (no DOM): used from the pass Web Worker and from tests.
// Times are epoch ms (UTC); angles degrees; distances km.

import {
  twoline2satrec,
  propagate,
  gstime,
  eciToGeodetic,
  eciToEcf,
  ecfToLookAngles,
  geodeticToEcf,
  degreesLat,
  degreesLong,
  type SatRec,
  type EciVec3,
  type EcfVec3,
  type GeodeticLocation,
} from "satellite.js";
import { subSolarPoint, sunElevation } from "./sun";
import type { Darkness, Look, MoonState, Observer, Pass, PassPoint, SunTimes, VisibilityReason } from "./types";

const RAD = Math.PI / 180;
const EARTH_RADIUS_KM = 6371;
const EARTH_ROT_RAD_S = 7.292115e-5;
/** Elevation a pass must reach to count for naked-eye viewing. */
const VIS_MIN_ELEV = 10;
/** Observer sun elevation below which the sky is dark enough (civil twilight end). */
const VIS_MAX_SUN = -6;
/** Faintest magnitude we call naked-eye visible (allowing for light pollution). */
const VIS_MAX_MAG = 4.5;

/**
 * Standard magnitudes (1000 km range, 50% illuminated) for objects with
 * well-published values only. Anything missing is treated as unknown.
 */
export const STD_MAG: Record<number, number> = {
  25544: -1.8, // ISS
  48274: -1.1, // CSS (Tianhe core)
  20580: 2.2, // Hubble Space Telescope
};

// ---------------------------------------------------------------------------
// Low-level geometry

type Vec3 = { x: number; y: number; z: number };

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (a: Vec3) => Math.sqrt(dot(a, a));
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

function observerGd(obs: Observer): GeodeticLocation {
  return { latitude: obs.lat * RAD, longitude: obs.lng * RAD, height: obs.heightKm || 0 };
}

function validVec(v: unknown): v is EciVec3<number> {
  if (!v || typeof v !== "object") return false;
  const p = v as Vec3;
  return Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
}

/** Unit vector toward the Sun in the Earth-fixed (ECEF) frame. */
function sunDirEcf(t: number): Vec3 {
  const s = subSolarPoint(new Date(t));
  const la = s.lat * RAD;
  const lo = s.lng * RAD;
  return { x: Math.cos(la) * Math.cos(lo), y: Math.cos(la) * Math.sin(lo), z: Math.sin(la) };
}

/** Cylindrical Earth-shadow model: in sunlight unless behind Earth inside its shadow cylinder. */
function isSunlit(posEcf: Vec3, sun: Vec3): boolean {
  const s = dot(posEcf, sun);
  if (s >= 0) return true;
  const perp = { x: posEcf.x - s * sun.x, y: posEcf.y - s * sun.y, z: posEcf.z - s * sun.z };
  return norm(perp) > EARTH_RADIUS_KM;
}

interface State {
  t: number;
  posEci: EciVec3<number>;
  velEci: EciVec3<number>;
  gmst: number;
  posEcf: EcfVec3<number>;
}

function state(rec: SatRec, t: number): State | null {
  const d = new Date(t);
  let pv;
  try {
    pv = propagate(rec, d);
  } catch {
    return null;
  }
  if (!validVec(pv.position) || !validVec(pv.velocity)) return null;
  const gmst = gstime(d);
  return { t, posEci: pv.position, velEci: pv.velocity, gmst, posEcf: eciToEcf(pv.position, gmst) };
}

/** Elevation only (fast path for scanning). Null on propagation error. */
function elevationAt(rec: SatRec, gd: GeodeticLocation, t: number): number | null {
  const s = state(rec, t);
  if (!s) return null;
  return ecfToLookAngles(gd, s.posEcf).elevation / RAD;
}

function phaseAngleDeg(posEcf: Vec3, obsEcf: Vec3, sun: Vec3): number {
  const toObs = sub(obsEcf, posEcf);
  const c = dot(toObs, sun) / norm(toObs);
  return Math.acos(Math.max(-1, Math.min(1, c))) / RAD;
}

// ---------------------------------------------------------------------------
// Public API

export function satrec(l1: string, l2: string): SatRec | null {
  try {
    const rec = twoline2satrec(l1.trim(), l2.trim());
    if (!rec || rec.error) return null;
    // satellite.js happily "parses" garbage into NaN elements with error 0.
    if (![rec.no, rec.ecco, rec.inclo, rec.jdsatepoch].every(Number.isFinite) || !(rec.no > 0)) return null;
    return rec;
  } catch {
    return null;
  }
}

/** Where the satellite is, seen from the observer, at time t. Null on propagation error. */
export function look(rec: SatRec, obs: Observer, t: number): Look | null {
  const s = state(rec, t);
  if (!s) return null;
  const gd = observerGd(obs);
  const la = ecfToLookAngles(gd, s.posEcf);
  const geo = eciToGeodetic(s.posEci, s.gmst);
  const obsEcf = geodeticToEcf(gd);

  // Earth-fixed velocity: rotate the inertial velocity, then remove the frame rotation (ω × r).
  const vr = eciToEcf(s.velEci, s.gmst);
  const vEcf = { x: vr.x + EARTH_ROT_RAD_S * s.posEcf.y, y: vr.y - EARTH_ROT_RAD_S * s.posEcf.x, z: vr.z };
  const rel = sub(s.posEcf, obsEcf);
  const range = norm(rel);

  let lng = degreesLong(geo.longitude);
  lng = ((lng + 540) % 360) - 180;
  let az = la.azimuth / RAD;
  az = ((az % 360) + 360) % 360;

  return {
    t,
    lat: degreesLat(geo.latitude),
    lng,
    altKm: geo.height,
    speedKmS: norm(s.velEci),
    azimuth: az,
    elevation: la.elevation / RAD,
    rangeKm: la.rangeSat,
    rangeRateKmS: dot(rel, vEcf) / range,
    sunlit: isSunlit(s.posEcf, sunDirEcf(t)),
  };
}

export function darknessAt(sunElevationDeg: number): Darkness {
  if (sunElevationDeg > -0.833) return "day";
  if (sunElevationDeg > -6) return "civil";
  if (sunElevationDeg > -12) return "nautical";
  if (sunElevationDeg > -18) return "astronomical";
  return "night";
}

/**
 * Apparent magnitude from the standard magnitude (1000 km, phase 90°), using a
 * diffuse (Lambertian) sphere phase function normalised to 1 at 90°.
 */
export function estimateMagnitude(stdMag: number, rangeKm: number, phaseAngleDeg: number): number {
  const phi = Math.max(0, Math.min(180, phaseAngleDeg)) * RAD;
  // F(φ)/F(90°) with F(φ) = (sin φ + (π − φ) cos φ)/π and F(90°) = 1/π.
  const ratio = Math.max(1e-6, Math.sin(phi) + (Math.PI - phi) * Math.cos(phi));
  return stdMag + 5 * Math.log10(rangeKm / 1000) - 2.5 * Math.log10(ratio);
}

/**
 * Ground distance from the observer at which a satellite at altKm appears at
 * elevationDeg (spherical Earth).
 */
export function elevationRingRadiusKm(altKm: number, elevationDeg: number): number {
  const e = elevationDeg * RAD;
  const c = (EARTH_RADIUS_KM / (EARTH_RADIUS_KM + altKm)) * Math.cos(e);
  const lambda = Math.acos(Math.max(-1, Math.min(1, c))) - e;
  return Math.max(0, lambda) * EARTH_RADIUS_KM;
}

export function groundTrack(
  rec: SatRec,
  from: number,
  to: number,
  stepS = 30,
): { t: number; lat: number; lng: number; altKm: number }[] {
  const out: { t: number; lat: number; lng: number; altKm: number }[] = [];
  const step = Math.max(1, stepS) * 1000;
  for (let t = from; t <= to; t += step) {
    const s = state(rec, t);
    if (!s) continue;
    const g = eciToGeodetic(s.posEci, s.gmst);
    let lng = degreesLong(g.longitude);
    lng = ((lng + 540) % 360) - 180;
    out.push({ t, lat: degreesLat(g.latitude), lng, altKm: g.height });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Root finding helpers

/** Bisection for a sign change of f on [a, b] (f(a) and f(b) of opposite sign), to tolMs. */
function bisect(f: (t: number) => number, a: number, b: number, tolMs: number): number {
  let fa = f(a);
  while (b - a > tolMs) {
    const m = (a + b) / 2;
    const fm = f(m);
    if (fm > 0 === fa > 0) {
      a = m;
      fa = fm;
    } else {
      b = m;
    }
  }
  return (a + b) / 2;
}

const INV_PHI = (Math.sqrt(5) - 1) / 2;

/** Golden-section search for the maximum of a unimodal f on [a, b], to tolMs. */
function goldenMax(f: (t: number) => number, a: number, b: number, tolMs: number): { t: number; v: number } {
  let c = b - INV_PHI * (b - a);
  let d = a + INV_PHI * (b - a);
  let fc = f(c);
  let fd = f(d);
  while (b - a > tolMs) {
    if (fc > fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - INV_PHI * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + INV_PHI * (b - a);
      fd = f(d);
    }
  }
  const t = (a + b) / 2;
  return { t, v: f(t) };
}

// ---------------------------------------------------------------------------
// Pass prediction

interface Segment {
  rise: number | null;
  set: number | null;
  /** Pre-computed culmination (grazing passes found between samples). */
  max?: { t: number; v: number };
}

export function predictPasses(
  rec: SatRec,
  norad: number,
  obs: Observer,
  from: number,
  to: number,
  opts?: { stepS?: number; stdMag?: number | null; minElevation?: number },
): Pass[] {
  if (!(to > from)) return [];
  const stepMs = Math.max(1, opts?.stepS ?? 30) * 1000;
  const stdMag = opts?.stdMag ?? null;
  const minElev = opts?.minElevation ?? 0;
  const gd = observerGd(obs);
  const el = (t: number) => elevationAt(rec, gd, t) ?? -90;

  // 1. Coarse scan (propagation failures are skipped).
  const ts: number[] = [];
  const es: number[] = [];
  const n = Math.ceil((to - from) / stepMs);
  for (let i = 0; i <= n; i++) {
    const t = Math.min(from + i * stepMs, to);
    const e = elevationAt(rec, gd, t);
    if (e === null) continue;
    ts.push(t);
    es.push(e);
  }
  if (ts.length === 0) return [];

  // 2. Horizon crossings → up segments.
  const TOL_CROSS = 50; // ms
  const TOL_MAX = 200; // ms
  const segs: Segment[] = [];
  let start: number | null = null;
  let up = es[0] > 0;
  for (let i = 1; i < ts.length; i++) {
    const nowUp = es[i] > 0;
    if (nowUp === up) continue;
    const tc = bisect(el, ts[i - 1], ts[i], TOL_CROSS);
    if (nowUp) start = tc;
    else segs.push({ rise: start, set: tc });
    up = nowUp;
  }
  if (up) segs.push({ rise: start, set: null });

  // 3. Grazing passes that rise and set between two samples: refine every
  //    negative local maximum near the horizon.
  for (let i = 1; i < ts.length - 1; i++) {
    const e = es[i];
    if (e > 0 || e < -10 || es[i - 1] > 0 || es[i + 1] > 0) continue;
    if (!(e >= es[i - 1] && e > es[i + 1])) continue;
    const m = goldenMax(el, ts[i - 1], ts[i + 1], TOL_MAX);
    if (m.v <= 0) continue;
    segs.push({
      rise: bisect(el, ts[i - 1], m.t, TOL_CROSS),
      set: bisect(el, m.t, ts[i + 1], TOL_CROSS),
      max: m,
    });
  }
  segs.sort((a, b) => (a.rise ?? from) - (b.rise ?? from));

  const obsEcf = geodeticToEcf(gd);
  const point = (t: number): PassPoint | null => {
    const s = state(rec, t);
    if (!s) return null;
    const la = ecfToLookAngles(gd, s.posEcf);
    const az = (((la.azimuth / RAD) % 360) + 360) % 360;
    return { t: Math.round(t), azimuth: az, elevation: la.elevation / RAD, rangeKm: la.rangeSat };
  };

  const passes: Pass[] = [];
  for (const seg of segs) {
    const lo = seg.rise ?? from;
    const hi = seg.set ?? to;

    // 4. Culmination.
    let m = seg.max;
    if (!m) {
      let k = -1;
      for (let i = 0; i < ts.length; i++) {
        if (ts[i] < lo || ts[i] > hi) continue;
        if (k < 0 || es[i] > es[k]) k = i;
      }
      if (k < 0) continue;
      const a = Math.max(lo, k > 0 ? ts[k - 1] : lo);
      const b = Math.min(hi, k < ts.length - 1 ? ts[k + 1] : hi);
      m = b > a ? goldenMax(el, a, b, TOL_MAX) : { t: ts[k], v: es[k] };
      // Window edges: the peak may sit exactly at a clamped bracket end.
      for (const t of [a, b, ts[k]]) {
        const v = el(t);
        if (v > m.v) m = { t, v };
      }
    }
    if (m.v < minElev) continue;

    const max = point(m.t);
    if (!max) continue;
    const rise = seg.rise === null ? null : point(seg.rise);
    const set = seg.set === null ? null : point(seg.set);

    // 5. Visibility: sample every 10 s while the satellite is up.
    let sunlitWhileUp = false;
    let anyDarkWhileHigh = false;
    let visFrom: number | null = null;
    let visTo: number | null = null;
    let brightest: number | null = null;
    const visibleAt = (t: number): { ok: boolean; mag: number | null; high: boolean; dark: boolean; lit: boolean } => {
      const s = state(rec, t);
      if (!s) return { ok: false, mag: null, high: false, dark: false, lit: false };
      const e = ecfToLookAngles(gd, s.posEcf).elevation / RAD;
      const high = e >= VIS_MIN_ELEV;
      const sun = sunDirEcf(t);
      const lit = isSunlit(s.posEcf, sun);
      const dark = sunElevation(obs.lat, obs.lng, new Date(t)) < VIS_MAX_SUN;
      let mag: number | null = null;
      if (lit && stdMag !== null) {
        const range = norm(sub(s.posEcf, obsEcf));
        mag = estimateMagnitude(stdMag, range, phaseAngleDeg(s.posEcf, obsEcf, sun));
      }
      const geomOk = high && lit && dark;
      return { ok: geomOk && mag !== null && mag <= VIS_MAX_MAG, mag: geomOk ? mag : null, high, dark, lit };
    };

    let geomVisible = false;
    if (max.elevation >= VIS_MIN_ELEV) {
      const STEP = 10_000;
      let prevT: number | null = null;
      let prevOk = false;
      for (let t = lo; ; t += STEP) {
        const tt = Math.min(t, hi);
        const v = visibleAt(tt);
        if (v.high) {
          if (v.lit) sunlitWhileUp = true;
          if (v.dark) anyDarkWhileHigh = true;
          if (v.lit && v.dark) geomVisible = true;
        }
        if (v.mag !== null && (brightest === null || v.mag < brightest)) brightest = v.mag;
        if (v.ok !== prevOk && prevT !== null) {
          const edge = bisect((x) => (visibleAt(x).ok ? 1 : -1), prevT, tt, 1000);
          if (v.ok && visFrom === null) visFrom = edge;
          if (!v.ok) visTo = edge;
        } else if (v.ok && prevT === null) {
          visFrom = tt;
        }
        if (v.ok) visTo = tt;
        prevT = tt;
        prevOk = v.ok;
        if (tt >= hi) break;
      }
    }

    const sunEl = sunElevation(obs.lat, obs.lng, new Date(max.t));
    let visibility: VisibilityReason;
    if (max.elevation < VIS_MIN_ELEV) visibility = "low";
    else if (!geomVisible) visibility = anyDarkWhileHigh ? "eclipsed" : "daylight";
    else if (stdMag === null || brightest === null || brightest > VIS_MAX_MAG) visibility = "faint";
    else visibility = "visible";

    // Magnitude at culmination, or the brightest visible moment if eclipsed then.
    let magnitude: number | null = null;
    if (stdMag !== null) {
      const s = state(rec, max.t);
      const sun = sunDirEcf(max.t);
      if (s && isSunlit(s.posEcf, sun)) {
        magnitude = estimateMagnitude(stdMag, max.rangeKm, phaseAngleDeg(s.posEcf, obsEcf, sun));
      } else {
        magnitude = brightest;
      }
    }

    const visible = visibility === "visible" && visFrom !== null;
    passes.push({
      id: `${norad}-${Math.round(max.t / 1000)}`,
      norad,
      rise,
      max,
      set,
      overhead: max.elevation >= 80,
      sunlitWhileUp,
      darkness: darknessAt(sunEl),
      sunElevation: sunEl,
      visibility,
      visibleFrom: visible ? Math.round(visFrom as number) : null,
      visibleTo: visible && visTo !== null ? Math.round(visTo) : null,
      magnitude,
    });
  }
  return passes;
}

// ---------------------------------------------------------------------------
// Sun and Moon

/** Twilight / rise / set events within [dayStartUtcMs, dayEndUtcMs). */
export function sunTimes(lat: number, lng: number, dayStartUtcMs: number, dayEndUtcMs: number): SunTimes {
  const f = (t: number) => sunElevation(lat, lng, new Date(t));
  const STEP = 5 * 60_000;
  const ts: number[] = [];
  const es: number[] = [];
  for (let t = dayStartUtcMs; t < dayEndUtcMs; t += STEP) {
    ts.push(t);
    es.push(f(t));
  }
  const last = dayEndUtcMs - 1;
  if (ts[ts.length - 1] !== last) {
    ts.push(last);
    es.push(f(last));
  }

  const crossing = (h: number, rising: boolean): number | null => {
    for (let i = 1; i < ts.length; i++) {
      const a = es[i - 1] - h;
      const b = es[i] - h;
      if (rising ? a <= 0 && b > 0 : a > 0 && b <= 0) {
        return Math.round(bisect((t) => f(t) - h, ts[i - 1], ts[i], 1000));
      }
    }
    return null;
  };

  let k = 0;
  for (let i = 1; i < es.length; i++) if (es[i] > es[k]) k = i;
  const a = ts[Math.max(0, k - 1)];
  const b = ts[Math.min(ts.length - 1, k + 1)];
  const noon = b > a ? goldenMax(f, a, b, 1000).t : ts[k];

  return {
    astronomicalDawn: crossing(-18, true),
    nauticalDawn: crossing(-12, true),
    civilDawn: crossing(-6, true),
    sunrise: crossing(-0.833, true),
    solarNoon: Math.round(noon),
    sunset: crossing(-0.833, false),
    civilDusk: crossing(-6, false),
    nauticalDusk: crossing(-12, false),
    astronomicalDusk: crossing(-18, false),
  };
}

const frac = (x: number) => x - Math.floor(x);
const ARCS = 3600 * 180 / Math.PI;

/**
 * Moon position and phase (Montenbruck & Pfleger "MiniMoon" series: a few
 * arcminutes in ecliptic position), with an approximate topocentric parallax
 * correction for elevation.
 */
export function moonState(lat: number, lng: number, t: number): MoonState {
  const jd = t / 86_400_000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525;

  const L0 = frac(0.606433 + 1336.855225 * T);
  const l = 2 * Math.PI * frac(0.374897 + 1325.55241 * T);
  const ls = 2 * Math.PI * frac(0.993133 + 99.997361 * T);
  const D = 2 * Math.PI * frac(0.827361 + 1236.853086 * T);
  const F = 2 * Math.PI * frac(0.259086 + 1342.227825 * T);

  const dL =
    22640 * Math.sin(l) - 4586 * Math.sin(l - 2 * D) + 2370 * Math.sin(2 * D) + 769 * Math.sin(2 * l) -
    668 * Math.sin(ls) - 412 * Math.sin(2 * F) - 212 * Math.sin(2 * l - 2 * D) - 206 * Math.sin(l + ls - 2 * D) +
    192 * Math.sin(l + 2 * D) - 165 * Math.sin(ls - 2 * D) - 125 * Math.sin(D) - 110 * Math.sin(l + ls) +
    148 * Math.sin(l - ls) - 55 * Math.sin(2 * F - 2 * D);
  const S = F + (dL + 412 * Math.sin(2 * F) + 541 * Math.sin(ls)) / ARCS;
  const h = F - 2 * D;
  const N =
    -526 * Math.sin(h) + 44 * Math.sin(l + h) - 31 * Math.sin(-l + h) - 23 * Math.sin(ls + h) +
    11 * Math.sin(-ls + h) - 25 * Math.sin(-2 * l + F) + 21 * Math.sin(-l + F);
  const lonM = 2 * Math.PI * frac(L0 + dL / 1296e3);
  const latM = (18520 * Math.sin(S) + N) / ARCS;
  const distKm =
    385000.56 - 20905.355 * Math.cos(l) - 3699.111 * Math.cos(2 * D - l) - 2955.968 * Math.cos(2 * D) -
    569.925 * Math.cos(2 * l);

  // Sun's ecliptic longitude (low precision).
  const d = jd - 2451545.0;
  const g = (357.528 + 0.9856003 * d) * RAD;
  const lonS = (280.46 + 0.9856474 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;

  // Ecliptic → equatorial.
  const eps = (23.43929111 - 0.0130042 * T) * RAD;
  const cx = Math.cos(latM) * Math.cos(lonM);
  const cy = Math.cos(latM) * Math.sin(lonM);
  const cz = Math.sin(latM);
  const x = cx;
  const y = cy * Math.cos(eps) - cz * Math.sin(eps);
  const z = cy * Math.sin(eps) + cz * Math.cos(eps);
  const ra = Math.atan2(y, x);
  const dec = Math.asin(z);

  // Equatorial → horizontal.
  const lst = gstime(new Date(t)) + lng * RAD;
  const H = lst - ra;
  const phi = lat * RAD;
  const sinAlt = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const az = Math.atan2(-Math.cos(dec) * Math.sin(H), Math.sin(dec) * Math.cos(phi) - Math.cos(dec) * Math.sin(phi) * Math.cos(H));
  // Topocentric parallax (spherical Earth).
  const altTopo = alt - Math.asin((EARTH_RADIUS_KM / distKm) * Math.cos(alt));

  // Phase from elongation.
  const cosElong = Math.cos(latM) * Math.cos(lonM - lonS);
  const illumination = (1 - cosElong) / 2;
  const elongDeg = ((((lonM - lonS) / RAD) % 360) + 360) % 360;
  const waxing = elongDeg < 180;

  let phaseName: string;
  if (elongDeg < 12 || elongDeg >= 348) phaseName = "New moon";
  else if (elongDeg < 84) phaseName = "Waxing crescent";
  else if (elongDeg < 96) phaseName = "First quarter";
  else if (elongDeg < 168) phaseName = "Waxing gibbous";
  else if (elongDeg < 192) phaseName = "Full moon";
  else if (elongDeg < 264) phaseName = "Waning gibbous";
  else if (elongDeg < 276) phaseName = "Last quarter";
  else phaseName = "Waning crescent";

  return {
    azimuth: (((az / RAD) % 360) + 360) % 360,
    elevation: altTopo / RAD,
    illumination,
    waxing,
    phaseName,
  };
}
