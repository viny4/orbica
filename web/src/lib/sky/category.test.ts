import { describe, expect, it } from "vitest";
import { groundKmAtMax, passCategory, tiltAtMax } from "./category";
import type { Pass } from "./types";

const pass = (norad: number, elevation: number, rangeKm: number, sunElevation = 40, t = 0): Pass =>
  ({ id: `${norad}-${t}`, norad, rise: null, set: null, max: { t, azimuth: 270, elevation, rangeKm }, overhead: elevation >= 80, sunElevation }) as unknown as Pass;

describe("pass categories", () => {
  it("measures ground distance and tilt from range and elevation", () => {
    expect(groundKmAtMax(pass(1, 90, 790))).toBeCloseTo(0, 5);
    // Sentinel-2C over Area 51 (watched.earth): 82.2° up, 97 km to the side, 7.0° tilt
    const p = pass(60989, 82.2, 800);
    expect(groundKmAtMax(p)).toBeGreaterThan(95);
    expect(groundKmAtMax(p)).toBeLessThan(115);
    expect(tiltAtMax(p)).toBeCloseTo(6.9, 0);
  });

  it("sorts passes", () => {
    const opts = { hasImage: () => false, now: 1 };
    expect(passCategory(pass(60989, 82, 800), { hasImage: () => true, now: 1 })).toBe("image");
    expect(passCategory(pass(60989, 82, 800), opts)).toBe("likely");
    expect(passCategory(pass(60989, 82, 800, -20), opts)).toBe(null); // night: optical records nothing
    expect(passCategory(pass(60989, 20, 2000), opts)).toBe(null); // outside the 290 km strip
    expect(passCategory(pass(39634, 82, 700, -20), opts)).toBe("could"); // radar sees at night
    expect(passCategory(pass(25544, 30, 700), opts)).toBe("overhead"); // ISS
  });
});
