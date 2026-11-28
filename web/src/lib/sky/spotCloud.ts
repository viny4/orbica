// "Was it cloudy at YOUR spot?" A scene's cloud % covers ~100 km and says
// little about one point: a scene can be 85% cloud and clear over the place,
// or 5% with the one cloud sitting on it. So we read the archive's own
// per-pixel classification in the 1 km box around the place: Sentinel-2's
// Scene Classification (SCL) or Landsat's QA_PIXEL bits, counted by Planetary
// Computer's statistics endpoint in one small request. Idea and class rules
// from Watched (github.com/dev-Armaan/satellites, MIT).

export type SpotVerdict = "clear" | "cloud" | "cirrus" | "shadow" | "unknown";
export interface SpotCloud {
  verdict: SpotVerdict;
  /** Share of the 1 km box that shows the ground (thin cirrus counts half), 0..1; null when unknown. */
  clear: number | null;
}

const STATS = "https://planetarycomputer.microsoft.com/api/data/v1/item/statistics";
const HALF_KM = 0.5;

/** Sentinel-2 SCL class: 8/9 cloud, 10 thin cirrus, 3 shadow, 0/1 no data. */
export function classifyScl(v: number): SpotVerdict {
  switch (Math.round(v)) {
    case 8:
    case 9:
      return "cloud";
    case 10:
      return "cirrus";
    case 3:
      return "shadow";
    case 0:
    case 1:
      return "unknown";
    default:
      return "clear";
  }
}

/** Landsat Collection 2 QA_PIXEL bits: 0 fill; 1 dilated cloud, 2 cirrus, 3 cloud; 4 shadow. */
export function classifyQa(v: number): SpotVerdict {
  const b = Math.round(v);
  if (b & 1) return "unknown";
  if (b & 0b1110) return "cloud";
  if (b & 0b10000) return "shadow";
  return "clear";
}

/** Majority verdict and clear share from a categorical histogram [[counts], [values]]. */
export function verdictOf(hist: [number[], number[]], classify: (v: number) => SpotVerdict): SpotCloud {
  const tally: Record<SpotVerdict, number> = { clear: 0, cloud: 0, cirrus: 0, shadow: 0, unknown: 0 };
  hist[1].forEach((v, i) => (tally[classify(v)] += hist[0][i] ?? 0));
  const known = tally.clear + tally.cloud + tally.cirrus + tally.shadow;
  if (!known) return { verdict: "unknown", clear: null };
  const verdict = (["clear", "cloud", "cirrus", "shadow"] as const).reduce((a, b) => (tally[b] > tally[a] ? b : a));
  return { verdict, clear: (tally.clear + tally.cirrus / 2) / known };
}

const cache = new Map<string, Promise<SpotCloud>>();

export function spotCloud(collection: "sentinel-2-l2a" | "landsat-c2-l2", item: string, lat: number, lng: number): Promise<SpotCloud> {
  const key = `${item}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const dLat = HALF_KM / 111.32;
  const dLng = HALF_KM / (111.32 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  const [w, s, e, n] = [lng - dLng, lat - dLat, lng + dLng, lat + dLat];
  const s2 = collection === "sentinel-2-l2a";
  const asset = s2 ? "SCL" : "qa_pixel";
  const p = fetch(`${STATS}?collection=${collection}&item=${encodeURIComponent(item)}&assets=${asset}&categorical=true`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } }),
  })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((j: { properties?: { statistics?: Record<string, { histogram?: [number[], number[]] }> } }) => {
      const h = j.properties?.statistics?.[`${asset}_b1`]?.histogram;
      return h ? verdictOf(h, s2 ? classifyScl : classifyQa) : { verdict: "unknown" as const, clear: null };
    });
  p.catch(() => cache.delete(key)); // failures are retried, not cached
  cache.set(key, p);
  return p.catch(() => ({ verdict: "unknown" as const, clear: null }));
}

export const SPOT_LABEL: Record<SpotVerdict, string> = {
  clear: "Clear over your spot",
  cloud: "Cloud over your spot",
  cirrus: "Thin haze over your spot",
  shadow: "Cloud shadow over your spot",
  unknown: "",
};
