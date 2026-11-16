import { describe, expect, it } from "vitest";
import { deriveConfig } from "./rocketConfig";

describe("deriveConfig: entity-specific launch configuration", () => {
  it("Pegasus is air-launched, winged, with three solid motors", () => {
    const c = deriveConfig({ name: "Pegasus XL", height_m: 16.9, diameter_m: 1.27, stages: 3 });
    expect(c.launchMode).toBe("air");
    expect(c.carrier).toMatch(/L-1011/);
    expect(c.wing).toBe(true);
    expect(c.propulsion).toBe("solid");
    expect(c.stages).toBe(3);
    expect(c.engines).toBe(1);
    expect(c.boosters).toBe(0);
  });
  it("Pegasus without a stage count still gets its three stages", () => {
    expect(deriveConfig({ name: "Pegasus" }).stages).toBe(3);
  });
  it("LauncherOne is air-launched but wingless and liquid", () => {
    const c = deriveConfig({ name: "LauncherOne", stages: 2 });
    expect(c.launchMode).toBe("air");
    expect(c.wing).toBe(false);
    expect(c.propulsion).toBe("liquid");
  });
  it("Falcon 9 stays a ground-launched liquid rocket with nine engines", () => {
    const c = deriveConfig({ name: "Falcon 9 Block 5", height_m: 70, diameter_m: 3.7, stages: 2 });
    expect(c.launchMode).toBe("ground");
    expect(c.wing).toBe(false);
    expect(c.engines).toBe(9);
  });
});
