import { describe, expect, it } from "vitest";
import { periodMin } from "./bulk";
import { countdown, passIntel, revisitExplanation, span } from "./intel";
import { predictPasses, satrec } from "./observe";
import type { Observer, Pass } from "./types";

const H = 3_600_000;
const mk = (t: number, el: number, extra: Partial<Pass> = {}): Pass => ({
  id: `1-${t}`,
  norad: 1,
  rise: { t: t - 300_000, azimuth: 0, elevation: 0, rangeKm: 2000 },
  max: { t, azimuth: 90, elevation: el, rangeKm: 500 },
  set: { t: t + 300_000, azimuth: 180, elevation: 0, rangeKm: 2000 },
  overhead: el >= 80,
  sunlitWhileUp: true,
  darkness: "night",
  sunElevation: -20,
  visibility: "low",
  visibleFrom: null,
  visibleTo: null,
  magnitude: null,
  ...extra,
});

describe("passIntel", () => {
  const T = Date.UTC(2026, 10, 15, 12);
  const list = [mk(T - 30 * H, 40), mk(T - 20 * H, 5), mk(T - 10 * H, 60), mk(T - H, 30), mk(T + 2 * H, 85, { visibility: "visible" }), mk(T + 14 * H, 20), mk(T + 50 * H, 70)];
  const r = passIntel(list, T);

  it("counts passes, last and next (≥ 10° only)", () => {
    expect(r.count.past24h).toBe(2); // −10 h and −1 h; the 5° pass doesn't count
    expect(r.count.past7d).toBe(3);
    expect(r.count.next24h).toBe(2);
    expect(r.count.next7d).toBe(3);
    expect(r.last!.max.t).toBe(T - H);
    expect(r.next!.max.t).toBe(T + 2 * H);
    expect(r.nextOverhead!.max.t).toBe(T + 2 * H);
    expect(r.nextVisible!.max.t).toBe(T + 2 * H);
    expect(r.highestNext!.max.elevation).toBe(85);
  });

  it("measures the real intervals between passes", () => {
    // ≥ 10° passes at −30, −10, −1, +2, +14, +50 h → gaps 20, 9, 3, 12, 36 h
    expect(r.gapsMin).toEqual([20, 9, 3, 12, 36].map((h) => h * 60));
    expect(r.meanGapMin).toBe(16 * 60);
    expect(r.minGapMin).toBe(180);
    expect(r.maxGapMin).toBe(36 * 60);
    expect(r.recentGapsMin).toEqual([9 * 60, 20 * 60]);
    expect(r.perDay.find((d) => d.offset === -1)!.count).toBe(2);
    expect(r.perDay.find((d) => d.offset === 0)!.count).toBe(2);
  });
});

describe("recurrence is not the orbital period", () => {
  it("the ISS comes back over Chengalpattu far less often than once per orbit", () => {
    const iss = satrec(
      "1 25544U 98067A   26318.30312735  .00009396  00000-0  17615-3 0  9994",
      "2 25544  51.6324 277.2306 0007380  24.2289 335.9045 15.49368089595028",
    )!;
    const obs: Observer = { lat: 12.6841, lng: 79.9836, heightKm: 0.057, name: "Chengalpattu" };
    const from = Date.UTC(2026, 10, 14);
    const r = passIntel(predictPasses(iss, 25544, obs, from, from + 48 * H), from + 24 * H, 0);
    expect(r.passes.length).toBeGreaterThan(3);
    expect(r.meanGapMin!).toBeGreaterThan(periodMin(iss) * 1.5);
    expect(revisitExplanation(periodMin(iss), r.meanGapMin, obs.lat, obs.name)).toMatch(/further west/);
  });
});

describe("formatting", () => {
  it("countdowns and spans", () => {
    expect(countdown(754_000)).toBe("12m 34s");
    expect(countdown(3 * H + 5 * 60_000)).toBe("3h 05m");
    expect(countdown(52 * H)).toBe("2d 4h");
    expect(countdown(-1)).toBe("now");
    expect(span(97)).toBe("1 h 37 min");
    expect(span(42)).toBe("42 min");
  });
});
