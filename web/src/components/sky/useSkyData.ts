"use client";

// Data for Your Sky, all fetched in the browser and cached for the page's life:
//   - the orbit catalogue (every current TLE, shared with the tracker)
//   - names / categories for each NORAD id (the tracker's meta feed)
//   - the "notable" set passes are predicted for
//   - per place: ground elevation, time zone and hourly cloud cover (Open-Meteo)

import { useEffect, useState } from "react";
import { loadCatalog, type Entry } from "@/lib/localTracker";
import { rpcFetch } from "@/lib/rpc";
import { SKY_CATALOG } from "@/lib/sky/catalog";

export interface SatMeta {
  norad: number;
  name: string;
  slug: string | null;
  purpose: string | null;
  constellation: string | null;
  owner: string | null;
  orbit: string | null;
}

export interface Notable {
  norad: number;
  name: string;
  slug: string | null;
}

export interface SkyData {
  entries: Entry[];
  byNorad: Map<number, Entry>;
  meta: Map<number, SatMeta>;
  notable: Notable[];
  /** Newest TLE epoch in the catalogue (ms), for the freshness note. */
  newestEpoch: number;
}

let metaPromise: Promise<Map<number, SatMeta>> | null = null;
function loadMeta(): Promise<Map<number, SatMeta>> {
  metaPromise ??= rpcFetch("/track/meta")
    .then((r) => (r.ok ? r.json() : []))
    .then((rows: any[]) => {
      const m = new Map<number, SatMeta>();
      for (const r of rows) {
        if (r?.norad == null) continue;
        m.set(Number(r.norad), {
          norad: Number(r.norad),
          name: r.name,
          slug: r.id ?? null,
          purpose: r.purpose ?? null,
          constellation: r.constellation ?? null,
          owner: r.owner ?? null,
          orbit: r.orbit ?? null,
        });
      }
      return m;
    })
    .catch(() => new Map());
  return metaPromise;
}

async function loadNotable(): Promise<Notable[]> {
  const fromCatalog: Notable[] = SKY_CATALOG.map((s) => ({ norad: s.norad, name: s.name, slug: s.slug }));
  try {
    const r = await rpcFetch("/sky/notable");
    const rows: Notable[] = r.ok ? await r.json() : [];
    const seen = new Set(fromCatalog.map((n) => n.norad));
    return [...fromCatalog, ...rows.filter((n) => !seen.has(n.norad) && seen.add(n.norad))];
  } catch {
    return fromCatalog;
  }
}

/** satrec.epochyr/epochdays → epoch ms. */
export function tleEpoch(rec: { epochyr: number; epochdays: number }): number {
  const year = rec.epochyr < 57 ? 2000 + rec.epochyr : 1900 + rec.epochyr;
  return Date.UTC(year, 0, 1) + (rec.epochdays - 1) * 86_400_000;
}

export function useSkyData(): { data: SkyData | null; error: string | null } {
  const [data, setData] = useState<SkyData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    // Orbits first (the globe and passes need only these); names and the
    // notable list fill in afterwards, so the first dots appear sooner.
    loadCatalog()
      .then((entries) => {
        if (!alive) return;
        const byNorad = new Map(entries.map((e) => [e.norad, e]));
        let newestEpoch = 0;
        for (const e of entries) newestEpoch = Math.max(newestEpoch, tleEpoch(e.rec));
        const base: Notable[] = SKY_CATALOG.map((s) => ({ norad: s.norad, name: s.name, slug: s.slug })).filter((n) => byNorad.has(n.norad));
        setData({ entries, byNorad, meta: new Map(), notable: base, newestEpoch });
        Promise.all([loadMeta(), loadNotable()]).then(([meta, notable]) => {
          if (alive) setData((d) => (d ? { ...d, meta, notable: notable.filter((n) => byNorad.has(n.norad)) } : d));
        });
      })
      .catch(() => alive && setError("Couldn't load orbit data. Check your connection and refresh."));
    return () => {
      alive = false;
    };
  }, []);
  return { data, error };
}

export interface PlaceInfo {
  heightKm: number;
  /** IANA time zone of the place (falls back to the browser's). */
  tz: string;
  /** Hourly cloud cover %, keyed by the hour's epoch ms. */
  clouds: Map<number, number>;
  ok: boolean;
}

const placeCache = new Map<string, Promise<PlaceInfo>>();
const browserTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function loadPlaceInfo(lat: number, lng: number): Promise<PlaceInfo> {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  if (!placeCache.has(key)) {
    placeCache.set(
      key,
      fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&hourly=cloud_cover&timezone=auto&timeformat=unixtime&past_days=1&forecast_days=3`,
      )
        .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
        .then((j) => {
          const clouds = new Map<number, number>();
          const times: number[] = j?.hourly?.time ?? [];
          const cc: (number | null)[] = j?.hourly?.cloud_cover ?? [];
          times.forEach((t, i) => cc[i] != null && clouds.set(t * 1000, cc[i] as number));
          return {
            heightKm: typeof j?.elevation === "number" ? Math.max(0, j.elevation) / 1000 : 0,
            tz: typeof j?.timezone === "string" && j.timezone !== "GMT" ? j.timezone : browserTz(),
            clouds,
            ok: true,
          };
        })
        .catch(() => ({ heightKm: 0, tz: browserTz(), clouds: new Map(), ok: false })),
    );
  }
  return placeCache.get(key)!;
}

/** Cloud cover for the hour containing t (null if unknown). */
export function cloudAt(info: PlaceInfo | null, t: number): number | null {
  if (!info) return null;
  const hour = Math.floor(t / 3_600_000) * 3_600_000;
  return info.clouds.get(hour) ?? null;
}

/** Format a time in the place's own time zone. */
export function fmtTime(t: number, tz: string, opts: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" }): string {
  try {
    return new Date(t).toLocaleString(undefined, { ...opts, timeZone: tz });
  } catch {
    return new Date(t).toLocaleString(undefined, opts);
  }
}

/** Short zone label, e.g. "IST" or "GMT+5:30". */
export function tzLabel(tz: string, t: number): string {
  try {
    const part = new Intl.DateTimeFormat(undefined, { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(t)).find((p) => p.type === "timeZoneName");
    return part?.value ?? tz;
  } catch {
    return tz;
  }
}
