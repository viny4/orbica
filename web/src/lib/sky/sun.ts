// Where the Sun is, accurately enough to say day / twilight / night at a place
// (NOAA's low-precision formulas: declination and equation of time from the
// fractional year; error well under 1° for this purpose).

const RAD = Math.PI / 180;

/** Sub-solar point: the spot on Earth where the Sun is straight overhead. */
export function subSolarPoint(when: Date): { lat: number; lng: number } {
  const startOfYear = Date.UTC(when.getUTCFullYear(), 0, 1);
  const dayOfYear = (when.getTime() - startOfYear) / 86_400_000; // fractional, 0-based
  const g = ((2 * Math.PI) / 365) * dayOfYear; // fractional year (radians)

  const decl =
    0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const eqTimeMin =
    229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));

  const utcMin = when.getUTCHours() * 60 + when.getUTCMinutes() + when.getUTCSeconds() / 60;
  let lng = -((utcMin + eqTimeMin) / 4 - 180); // the Sun moves 1° of longitude per 4 minutes
  lng = ((lng + 540) % 360) - 180;
  return { lat: decl / RAD, lng };
}

/** Sun's elevation above the horizon at a place, in degrees (negative = below). */
export function sunElevation(lat: number, lng: number, when: Date): number {
  const s = subSolarPoint(when);
  return 90 - centralAngleDeg(lat, lng, s.lat, s.lng);
}

/** Great-circle angle between two points, in degrees. */
export function centralAngleDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p1 = lat1 * RAD;
  const p2 = lat2 * RAD;
  const dp = p2 - p1;
  const dl = (lng2 - lng1) * RAD;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(a)))) / RAD;
}

export type Light = "day" | "twilight" | "night";

export function lightAt(sunElevDeg: number): Light {
  if (sunElevDeg > 0) return "day";
  if (sunElevDeg > -6) return "twilight";
  return "night";
}
