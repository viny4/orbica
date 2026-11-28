// Cloud at the spot: histograms are real Planetary Computer answers for the
// 1 km around Groom Lake (Sentinel-2 SCL, Nov 2026) and a Landsat 9 QA_PIXEL.

import { describe, expect, it } from "vitest";
import { classifyQa, classifyScl, verdictOf } from "./spotCloud";

describe("spot cloud", () => {
  it("reads Sentinel-2 SCL classes", () => {
    expect(verdictOf([[2835], [9]], classifyScl)).toEqual({ verdict: "cloud", clear: 0 }); // S2A 25 Nov
    expect(verdictOf([[2835], [5]], classifyScl)).toEqual({ verdict: "clear", clear: 1 }); // S2C 23 Nov
    expect(classifyScl(10)).toBe("cirrus");
    expect(classifyScl(3)).toBe("shadow");
  });

  it("reads Landsat QA_PIXEL bits", () => {
    const v = verdictOf([[1315, 12, 6], [21824, 22080, 22280]], classifyQa);
    expect(v.verdict).toBe("clear");
    expect(v.clear).toBeGreaterThan(0.98);
    expect(classifyQa(1)).toBe("unknown");
    expect(classifyQa(1 << 3)).toBe("cloud");
    expect(classifyQa(1 << 4)).toBe("shadow");
  });

  it("is unknown with no readable pixels", () => {
    expect(verdictOf([[400], [0]], classifyScl)).toEqual({ verdict: "unknown", clear: null });
  });
});
