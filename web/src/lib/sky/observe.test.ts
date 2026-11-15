import { describe, expect, it } from "vitest";
import { ecfToLookAngles, eciToEcf, gstime, propagate, type EciVec3 } from "satellite.js";
import {
  darknessAt,
  elevationRingRadiusKm,
  estimateMagnitude,
  groundTrack,
  look,
  moonState,
  predictPasses,
  satrec,
  STD_MAG,
  sunTimes,
} from "./observe";
import type { Observer, Pass } from "./types";

// Real element sets from the Orbica database (tle_snapshots, captured 2026-11-14 20:19 UTC).
// ISS epoch 26318.30312735 = 2026-11-14 07:16:30 UTC.
const ISS_L1 = "1 25544U 98067A   26318.30312735  .00009396  00000-0  17615-3 0  9994";
const ISS_L2 = "2 25544  51.6324 277.2306 0007380  24.2289 335.9045 15.49368089595028";
// GOES 18 (GEO, ~137.0° W), epoch 26318.48781147 = 2026-11-14 11:42:27 UTC.
const GOES18_L1 = "1 51850U 22021A   26318.48781147  .00000109  00000-0  00000+0 0  9995";
const GOES18_L2 = "2 51850   0.0175 254.4526 0000118  23.3913 174.3777  1.00270241  8105";

const H = 3_600_000;
const FROM = Date.UTC(2026, 10, 14); // window starts ~7 h before the ISS epoch
const TO = FROM + 48 * H;

const site = (name: string, lat: number, lng: number): Observer => ({ name, lat, lng, heightKm: 0 });
const CHENGALPATTU = site("Chengalpattu", 12.6841, 79.9836);
const TROMSO = site("Tromsø", 69.65, 18.96);
const MCMURDO = site("McMurdo", -77.84, 166.69);
const HONOLULU = site("Honolulu", 21.31, -157.86);
const NEW_YORK = site("New York", 40.71, -74.0);

const iss = satrec(ISS_L1, ISS_L2)!;
const goes = satrec(GOES18_L1, GOES18_L2)!;

function elevation(obs: Observer, t: number): number {
  return look(iss, obs, t)!.elevation;
}

function checkInvariants(passes: Pass[], obs: Observer, from: number, to: number) {
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    expect(p.id).toBe(`25544-${Math.round(p.max.t / 1000)}`);
    if (p.rise) {
      expect(Math.abs(p.rise.elevation)).toBeLessThan(0.05);
      expect(p.rise.t).toBeLessThan(p.max.t);
    }
    if (p.set) {
      expect(Math.abs(p.set.elevation)).toBeLessThan(0.05);
      expect(p.max.t).toBeLessThan(p.set.t);
    }
    const lo = p.rise?.t ?? from;
    const hi = p.set?.t ?? to;
    for (let t = lo; t <= hi; t += 5000) {
      expect(p.max.elevation).toBeGreaterThanOrEqual(elevation(obs, t) - 1e-6);
    }
    expect(p.overhead).toBe(p.max.elevation >= 80);
    expect(p.darkness).toBe(darknessAt(p.sunElevation));
    if (p.max.elevation < 10) expect(p.visibility).toBe("low");
    if (p.visibility === "visible") {
      expect(p.visibleFrom).not.toBeNull();
      expect(p.visibleTo).not.toBeNull();
      expect(p.visibleFrom!).toBeLessThanOrEqual(p.visibleTo!);
    } else {
      expect(p.visibleFrom).toBeNull();
      expect(p.visibleTo).toBeNull();
    }
    if (i > 0) {
      const prev = passes[i - 1];
      expect(prev.set).not.toBeNull();
      expect(prev.set!.t).toBeLessThan(lo);
    }
  }
}

/** Every sampled moment above 0.5° lies in some pass; every pass contains a positive sample. */
function bruteForce(passes: Pass[], obs: Observer, from: number, to: number) {
  const span = (p: Pass) => [p.rise?.t ?? from, p.set?.t ?? to] as const;
  for (let t = from; t <= to; t += 10_000) {
    if (elevation(obs, t) > 0.5) {
      expect(passes.some((p) => span(p)[0] <= t && t <= span(p)[1]), `uncovered at ${new Date(t).toISOString()}`).toBe(true);
    }
  }
  for (const p of passes) {
    const [lo, hi] = span(p);
    expect(elevation(obs, (lo + hi) / 2)).toBeGreaterThan(0);
  }
}

describe("satrec", () => {
  it("parses good TLEs and rejects garbage", () => {
    expect(iss).not.toBeNull();
    expect(satrec("1 garbage", "2 garbage")).toBeNull();
  });
});

describe("look", () => {
  it("matches satellite.js look angles", () => {
    for (const t of [FROM, FROM + 3 * H, FROM + 17.5 * H]) {
      const l = look(iss, CHENGALPATTU, t)!;
      const d = new Date(t);
      const pv = propagate(iss, d);
      const ecf = eciToEcf(pv.position as EciVec3<number>, gstime(d));
      const ref = ecfToLookAngles({ latitude: (12.6841 * Math.PI) / 180, longitude: (79.9836 * Math.PI) / 180, height: 0 }, ecf);
      expect(Math.abs(l.elevation - (ref.elevation * 180) / Math.PI)).toBeLessThan(0.01);
      const azRef = (((ref.azimuth * 180) / Math.PI) % 360 + 360) % 360;
      expect(Math.abs(l.azimuth - azRef)).toBeLessThan(0.01);
      expect(Math.abs(l.rangeKm - ref.rangeSat)).toBeLessThan(1e-6);
      expect(l.altKm).toBeGreaterThan(350);
      expect(l.altKm).toBeLessThan(450);
      expect(l.speedKmS).toBeGreaterThan(7.5);
      expect(l.speedKmS).toBeLessThan(7.8);
    }
  });

  it("range rate is negative before culmination, positive after, and matches a finite difference", () => {
    const pass = predictPasses(iss, 25544, CHENGALPATTU, FROM, TO).find((p) => p.max.elevation > 20)!;
    expect(pass).toBeDefined();
    expect(look(iss, CHENGALPATTU, pass.max.t - 60_000)!.rangeRateKmS).toBeLessThan(0);
    expect(look(iss, CHENGALPATTU, pass.max.t + 60_000)!.rangeRateKmS).toBeGreaterThan(0);
    const t = pass.max.t - 120_000;
    const fd = (look(iss, CHENGALPATTU, t + 500)!.rangeKm - look(iss, CHENGALPATTU, t - 500)!.rangeKm) / 1;
    expect(Math.abs(look(iss, CHENGALPATTU, t)!.rangeRateKmS - fd)).toBeLessThan(0.01);
  });
});

describe("predictPasses (ISS, 48 h)", () => {
  it("Chengalpattu: invariants, plausible count, brute-force coverage", () => {
    const passes = predictPasses(iss, 25544, CHENGALPATTU, FROM, TO, { stdMag: STD_MAG[25544] });
    expect(passes.length).toBeGreaterThanOrEqual(6);
    expect(passes.length).toBeLessThanOrEqual(16);
    checkInvariants(passes, CHENGALPATTU, FROM, TO);
    bruteForce(passes, CHENGALPATTU, FROM, TO);
  });

  it("Tromsø: invariants and coverage", () => {
    const passes = predictPasses(iss, 25544, TROMSO, FROM, TO);
    checkInvariants(passes, TROMSO, FROM, TO);
    bruteForce(passes, TROMSO, FROM, TO);
    for (const p of passes) expect(p.max.elevation).toBeLessThan(15);
  });

  it("McMurdo: nothing climbs above ~10°", () => {
    const passes = predictPasses(iss, 25544, MCMURDO, FROM, TO);
    checkInvariants(passes, MCMURDO, FROM, TO);
    bruteForce(passes, MCMURDO, FROM, TO);
    for (const p of passes) expect(p.max.elevation).toBeLessThan(10);
  });

  it("New York: finds naked-eye passes with magnitude and visible span", () => {
    const passes = predictPasses(iss, 25544, NEW_YORK, FROM, TO, { stdMag: -1.8 });
    checkInvariants(passes, NEW_YORK, FROM, TO);
    const vis = passes.filter((p) => p.visibility === "visible");
    expect(vis.length).toBeGreaterThan(0);
    for (const p of vis) {
      expect(p.magnitude).not.toBeNull();
      expect(p.magnitude!).toBeLessThanOrEqual(4.5);
      expect(p.sunlitWhileUp).toBe(true);
      expect(p.visibleFrom!).toBeGreaterThanOrEqual(p.rise?.t ?? FROM);
      expect(p.visibleTo!).toBeLessThanOrEqual(p.set?.t ?? TO);
    }
    // Same geometry with unknown standard magnitude is never called visible.
    const unknown = predictPasses(iss, 25544, NEW_YORK, FROM, TO, { stdMag: null });
    expect(unknown.some((p) => p.visibility === "visible")).toBe(false);
    expect(unknown.every((p) => p.magnitude === null)).toBe(true);
  });

  it("window edges: mid-pass start gives rise null, mid-pass end gives set null", () => {
    const passes = predictPasses(iss, 25544, CHENGALPATTU, FROM, TO);
    const p = passes.find((x) => x.max.elevation > 20)!;
    const start = predictPasses(iss, 25544, CHENGALPATTU, p.max.t, p.max.t + 6 * H);
    expect(start[0].rise).toBeNull();
    expect(start[0].set).not.toBeNull();
    expect(Math.abs(start[0].set!.t - p.set!.t)).toBeLessThan(1000);
    const end = predictPasses(iss, 25544, CHENGALPATTU, p.max.t - 6 * H, p.max.t);
    const last = end[end.length - 1];
    expect(last.set).toBeNull();
    expect(last.rise).not.toBeNull();
    expect(Math.abs(last.rise!.t - p.rise!.t)).toBeLessThan(1000);
  });

  it("is fast", () => {
    const t0 = performance.now();
    predictPasses(iss, 25544, CHENGALPATTU, FROM, TO, { stdMag: -1.8 });
    expect(performance.now() - t0).toBeLessThan(200);
  });
});

describe("predictPasses (GEO)", () => {
  it("never sets where it is visible", () => {
    const passes = predictPasses(goes, 51850, HONOLULU, FROM, TO);
    expect(passes).toHaveLength(1);
    const p = passes[0];
    expect(p.rise).toBeNull();
    expect(p.set).toBeNull();
    const l = look(goes, HONOLULU, FROM + 7 * H)!;
    expect(Math.abs(p.max.elevation - l.elevation)).toBeLessThan(0.5);
    expect(l.elevation).toBeGreaterThan(40);
    expect(l.lng).toBeGreaterThan(-138);
    expect(l.lng).toBeLessThan(-136);
  });

  it("never rises where it is below the horizon", () => {
    expect(predictPasses(goes, 51850, CHENGALPATTU, FROM, TO)).toEqual([]);
  });
});

describe("sun", () => {
  it("darknessAt thresholds", () => {
    expect(darknessAt(5)).toBe("day");
    expect(darknessAt(-3)).toBe("civil");
    expect(darknessAt(-9)).toBe("nautical");
    expect(darknessAt(-15)).toBe("astronomical");
    expect(darknessAt(-30)).toBe("night");
  });

  it("Chennai sunrise/sunset on 2026-06-21 (published 05:43 / 18:38 IST)", () => {
    const st = sunTimes(13.08, 80.27, Date.UTC(2026, 5, 21), Date.UTC(2026, 5, 22));
    const tol = 3 * 60_000;
    expect(Math.abs(st.sunrise! - Date.UTC(2026, 5, 21, 0, 13))).toBeLessThan(tol);
    expect(Math.abs(st.sunset! - Date.UTC(2026, 5, 21, 13, 8))).toBeLessThan(tol);
    expect(st.solarNoon).toBeGreaterThan(st.sunrise!);
    expect(st.solarNoon).toBeLessThan(st.sunset!);
    expect(st.civilDusk!).toBeGreaterThan(st.sunset!);
    expect(st.nauticalDusk!).toBeGreaterThan(st.civilDusk!);
    expect(st.astronomicalDusk!).toBeGreaterThan(st.nauticalDusk!);
  });

  it("polar day at Tromsø on 2026-06-21", () => {
    const st = sunTimes(69.65, 18.96, Date.UTC(2026, 5, 21), Date.UTC(2026, 5, 22));
    expect(st.sunrise).toBeNull();
    expect(st.sunset).toBeNull();
    expect(st.civilDusk).toBeNull();
    expect(typeof st.solarNoon).toBe("number");
  });
});

describe("moon", () => {
  it("full at the 2026-03-03 total lunar eclipse (11:38 UTC)", () => {
    const m = moonState(13, 80, Date.parse("2026-03-03T11:38:00Z"));
    expect(m.illumination).toBeGreaterThan(0.97);
    expect(m.phaseName).toBe("Full moon");
  });

  it("full on 2026-05-31 08:45 UTC (blue moon)", () => {
    expect(moonState(13, 80, Date.parse("2026-05-31T08:45:00Z")).illumination).toBeGreaterThan(0.97);
  });

  it("new at the 2026-02-17 annular solar eclipse (12:01 UTC)", () => {
    const m = moonState(13, 80, Date.parse("2026-02-17T12:01:00Z"));
    expect(m.illumination).toBeLessThan(0.03);
    expect(m.phaseName).toBe("New moon");
  });

  it("waxing between new and full", () => {
    const m = moonState(13, 80, Date.parse("2026-02-24T12:00:00Z"));
    expect(m.waxing).toBe(true);
    expect(m.illumination).toBeGreaterThan(0.3);
    expect(m.illumination).toBeLessThan(0.7);
  });
});

describe("geometry helpers", () => {
  it("elevationRingRadiusKm", () => {
    expect(elevationRingRadiusKm(400, 90)).toBeCloseTo(0, 6);
    const r0 = elevationRingRadiusKm(400, 0);
    expect(r0).toBeGreaterThan(2200);
    expect(r0).toBeLessThan(2300);
    expect(elevationRingRadiusKm(400, 30)).toBeLessThan(r0);
  });

  it("estimateMagnitude", () => {
    expect(estimateMagnitude(-1.8, 1000, 90)).toBeCloseTo(-1.8, 9);
    expect(estimateMagnitude(-1.8, 2000, 90)).toBeCloseTo(-1.8 + 5 * Math.log10(2), 9);
    // Full phase is brighter by 2.5·log10(π).
    expect(estimateMagnitude(0, 1000, 0)).toBeCloseTo(-2.5 * Math.log10(Math.PI), 9);
    expect(estimateMagnitude(0, 1000, 150)).toBeGreaterThan(estimateMagnitude(0, 1000, 60));
  });

  it("groundTrack", () => {
    const tr = groundTrack(iss, FROM, FROM + 93 * 60_000, 60);
    expect(tr.length).toBe(94);
    for (const p of tr) {
      expect(Math.abs(p.lat)).toBeLessThanOrEqual(52);
      expect(p.lng).toBeGreaterThanOrEqual(-180);
      expect(p.lng).toBeLessThanOrEqual(180);
    }
  });
});
