// Your Sky helpers: the whole-catalogue "above the horizon" pass, closest
// approach, motion, designators and the visibility wording. Uses the same real
// ISS elements as observe.test.ts so propagation is near its epoch.

import { describe, expect, it } from "vitest";
import { aboveHorizon, inclinationDeg, intlDesignator, periodMin } from "./bulk";
import { closestApproach, compass16, heightWords, inTime, motionOf, unwrapTrack, visibilityExplanation } from "./explain";
import { look, predictPasses, satrec } from "./observe";
import type { Observer, Pass } from "./types";

const ISS_L1 = "1 25544U 98067A   26318.30312735  .00009396  00000-0  17615-3 0  9994";
const ISS_L2 = "2 25544  51.6324 277.2306 0007380  24.2289 335.9045 15.49368089595028";
const iss = satrec(ISS_L1, ISS_L2)!;
const FROM = Date.UTC(2026, 10, 14);
const TO = FROM + 48 * 3_600_000;
const chengalpattu: Observer = { lat: 12.6841, lng: 79.9836, heightKm: 0.057, name: "Chengalpattu" };

const passes = predictPasses(iss, 25544, chengalpattu, FROM, TO);

describe("aboveHorizon", () => {
  it("agrees with look() on whether, and how high, the ISS is up", () => {
    for (const p of passes.slice(0, 3)) {
      const t = p.max.t;
      const dots = aboveHorizon([{ norad: 25544, rec: iss }], chengalpattu, t);
      expect(dots).toHaveLength(1);
      expect(dots[0].elevation).toBeCloseTo(look(iss, chengalpattu, t)!.elevation, 3);
      expect(dots[0].elevation).toBeCloseTo(p.max.elevation, 1);
    }
  });
  it("omits it when it's below the horizon", () => {
    const below = (passes[0].set!.t + passes[1].rise!.t) / 2;
    expect(look(iss, chengalpattu, below)!.elevation).toBeLessThan(0);
    expect(aboveHorizon([{ norad: 25544, rec: iss }], chengalpattu, below)).toHaveLength(0);
  });
});

describe("closestApproach", () => {
  it("finds the pass's culmination from before it (approaching) and after it (receding)", () => {
    const p = passes.find((q) => q.rise && q.set)!;
    const before = closestApproach(iss, chengalpattu, p.rise!.t + 30_000)!;
    const after = closestApproach(iss, chengalpattu, p.set!.t - 30_000)!;
    // minimum range and maximum elevation coincide within a few seconds
    expect(Math.abs(before.t - p.max.t)).toBeLessThan(5_000);
    expect(Math.abs(after.t - p.max.t)).toBeLessThan(5_000);
    expect(before.rangeKm).toBeCloseTo(p.max.rangeKm, -1);
  });
  it("labels the motion correctly", () => {
    const p = passes.find((q) => q.rise && q.set)!;
    const t1 = p.rise!.t + 30_000;
    const l1 = look(iss, chengalpattu, t1)!;
    expect(motionOf(l1, closestApproach(iss, chengalpattu, t1), t1)).toBe("approaching");
    const t2 = p.set!.t - 30_000;
    const l2 = look(iss, chengalpattu, t2)!;
    expect(motionOf(l2, closestApproach(iss, chengalpattu, t2), t2)).toBe("receding");
    const t3 = p.max.t + 10_000;
    expect(motionOf(look(iss, chengalpattu, t3)!, closestApproach(iss, chengalpattu, t3), t3)).toBe("overhead");
  });
});

describe("orbit facts from the TLE", () => {
  it("reads the international designator, inclination and period", () => {
    expect(intlDesignator(ISS_L1)).toBe("1998-067A");
    expect(inclinationDeg(iss)).toBeCloseTo(51.6324, 3);
    expect(periodMin(iss)).toBeCloseTo(1440 / 15.49368089, 1);
  });
});

describe("wording", () => {
  it("compass, heights and relative times", () => {
    expect(compass16(0)).toBe("N");
    expect(compass16(359)).toBe("N");
    expect(compass16(135)).toBe("SE");
    expect(compass16(292.5)).toBe("WNW");
    expect(heightWords(85)).toBe("straight overhead");
    expect(heightWords(12)).toBe("low in the sky");
    expect(inTime(4 * 60_000)).toBe("in 4 min");
    expect(inTime(-125 * 60_000)).toBe("2 h 5 min ago");
  });
  it("explains every visibility verdict without inventing numbers", () => {
    const base: Pass = { ...passes[0] };
    expect(visibilityExplanation({ ...base, visibility: "eclipsed" }, null)).toMatch(/shadow/);
    expect(visibilityExplanation({ ...base, visibility: "low", max: { ...base.max, elevation: 7.2 } }, null)).toMatch(/never climbs above 10°/);
    expect(visibilityExplanation({ ...base, visibility: "daylight", sunElevation: 25 }, null)).toMatch(/25° up/);
    expect(visibilityExplanation({ ...base, visibility: "faint", magnitude: null }, null)).toMatch(/isn't catalogued/);
    const vis = visibilityExplanation({ ...base, visibility: "visible", magnitude: -2.4, max: { ...base.max, elevation: 70 } }, 85);
    expect(vis).toMatch(/magnitude -2.4/);
    expect(vis).toMatch(/85% cloud/);
  });
});

describe("unwrapTrack", () => {
  it("keeps a track continuous across the antimeridian", () => {
    const out = unwrapTrack(
      [
        { lat: 0, lng: 178 },
        { lat: 1, lng: -179 },
        { lat: 2, lng: -176 },
      ],
      175,
    );
    expect(out.map((p) => p[0])).toEqual([178, 181, 184]);
  });
});
