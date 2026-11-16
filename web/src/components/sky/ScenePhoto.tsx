"use client";

// The real photo a satellite took of a place on one pass. For Sentinel-2 and
// Landsat we search the public archive (Microsoft Planetary Computer, free,
// no key) for the scene captured within minutes of the predicted pass, then
// cut a 10 km square around the place from it. If there is no such scene we
// say so plainly: the place was outside the camera's strip, the camera was
// off, or the archive hasn't published it yet. Never a stand-in photo.
// The approach (STAC search matched to the pass) follows Watched
// (github.com/dev-Armaan/satellites, MIT).

import { viaCache } from "@/lib/sky/imgCache";
import { useEffect, useState } from "react";

const STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search";
const RENDER = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox";

type Mission = { collection: "sentinel-2-l2a" | "landsat-c2-l2"; platform: string; label: string; pixel: number };
const MISSIONS: Record<number, Mission> = {
  40697: { collection: "sentinel-2-l2a", platform: "Sentinel-2A", label: "Sentinel-2A · MSI", pixel: 10 },
  42063: { collection: "sentinel-2-l2a", platform: "Sentinel-2B", label: "Sentinel-2B · MSI", pixel: 10 },
  60989: { collection: "sentinel-2-l2a", platform: "Sentinel-2C", label: "Sentinel-2C · MSI", pixel: 10 },
  39084: { collection: "landsat-c2-l2", platform: "landsat-8", label: "Landsat 8 · OLI", pixel: 30 },
  49260: { collection: "landsat-c2-l2", platform: "landsat-9", label: "Landsat 9 · OLI-2", pixel: 30 },
};
export const hasScenePhoto = (norad: number) => norad in MISSIONS;

interface Scene {
  id: string;
  time: string;
  cloud: number | null;
}

const HALF_KM = 5;
const WINDOW_MS = 30 * 60_000;

function box(lat: number, lng: number) {
  const dLat = HALF_KM / 111.32;
  const dLng = HALF_KM / (111.32 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map((v) => v.toFixed(5)).join(",");
}

function renderUrl(m: Mission, id: string, lat: number, lng: number, px: number) {
  const q =
    m.collection === "sentinel-2-l2a"
      ? "assets=visual&asset_bidx=visual%7C1,2,3&nodata=0"
      : "assets=red&assets=green&assets=blue&color_formula=gamma+RGB+2.7,+saturation+1.5,+sigmoidal+RGB+15+0.55&nodata=0";
  return `${RENDER}/${box(lat, lng)}/${px}x${px}.jpg?collection=${m.collection}&item=${encodeURIComponent(id)}&${q}`;
}

/** The archive scene a satellite captured of a place within minutes of `t`
 *  (null: none published). Cached, so the panel and the map share one search. */
const sceneCache = new Map<string, Promise<Scene | null>>();
export function findScene(norad: number, t: number, lat: number, lng: number): Promise<Scene | null> {
  const m = MISSIONS[norad];
  if (!m || t > Date.now()) return Promise.resolve(null);
  const key = `${norad}|${Math.round(t / 60_000)}|${lat.toFixed(4)}|${lng.toFixed(4)}`;
  const hit = sceneCache.get(key);
  if (hit) return hit;
  const d = 0.0005;
  const params = new URLSearchParams({
    collections: m.collection,
    bbox: [lng - d, lat - d, lng + d, lat + d].join(","),
    datetime: `${new Date(t - WINDOW_MS).toISOString()}/${new Date(t + WINDOW_MS).toISOString()}`,
    limit: "10",
  });
  const p = fetch(`${STAC}?${params}`)
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((j: { features?: { id: string; properties: Record<string, unknown> }[] }) => {
      const hits = (j.features ?? [])
        .filter((f) => String(f.properties.platform ?? "").toLowerCase() === m.platform.toLowerCase())
        .map((f) => ({ id: f.id, time: String(f.properties.datetime), cloud: typeof f.properties["eo:cloud_cover"] === "number" ? (f.properties["eo:cloud_cover"] as number) : null }))
        .sort((a, b) => Math.abs(Date.parse(a.time) - t) - Math.abs(Date.parse(b.time) - t));
      return hits[0] ?? null;
    });
  p.catch(() => sceneCache.delete(key)); // a failed search may be retried
  sceneCache.set(key, p);
  return p;
}

/** The 10 km square around the place [w, s, e, n] and a photo URL of it. */
export function scenePhotoUrl(norad: number, sceneId: string, lat: number, lng: number, px = 640) {
  const m = MISSIONS[norad];
  return m ? renderUrl(m, sceneId, lat, lng, px) : null;
}
export function placeBox(lat: number, lng: number): [number, number, number, number] {
  return box(lat, lng).split(",").map(Number) as [number, number, number, number];
}

type State = { k: "loading" } | { k: "found"; scene: Scene } | { k: "none"; reason: "future" | "pending" | "missed" } | { k: "error" };

export function ScenePhoto({ norad, t, lat, lng, place }: { norad: number; t: number; lat: number; lng: number; place: string }) {
  const m = MISSIONS[norad];
  const [state, setState] = useState<State>({ k: "loading" });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!m) return;
    setLoaded(false);
    if (t > Date.now()) {
      setState({ k: "none", reason: "future" });
      return;
    }
    setState({ k: "loading" });
    let gone = false;
    findScene(norad, t, lat, lng)
      .then((scene) => {
        if (gone) return;
        if (scene) setState({ k: "found", scene });
        // archives publish hours to a few days after capture
        else setState({ k: "none", reason: Date.now() - t < 3 * 86_400_000 ? "pending" : "missed" });
      })
      .catch(() => !gone && setState({ k: "error" }));
    return () => {
      gone = true;
    };
  }, [m, norad, t, lat, lng]);

  if (!m) return null;

  if (state.k !== "found") {
    const msg =
      state.k === "loading"
        ? "Searching the public archive for this pass's photo…"
        : state.k === "error"
          ? "The image archive didn't answer. Try again in a moment."
          : state.reason === "future"
            ? `This pass hasn't happened yet. Once it has and ${m.platform} publishes its scenes (hours to days later), the real photo of ${place} shows here.`
            : state.reason === "pending"
              ? `No photo of ${place} from this pass is published yet. ${m.platform.startsWith("Sentinel") ? "ESA" : "USGS"} usually publishes within hours to a few days.`
              : `No photo of ${place} from this pass. The place was outside the camera's strip, or the camera wasn't recording.`;
    return (
      <div className="mt-2 grid aspect-square place-items-center border border-line bg-surface/40 p-6 text-center text-xs leading-relaxed text-ink-3">
        <p className={state.k === "loading" ? "animate-pulse" : ""}>{msg}</p>
      </div>
    );
  }

  const s = state.scene;
  const src = viaCache(renderUrl(m, s.id, lat, lng, 640));
  const big = viaCache(renderUrl(m, s.id, lat, lng, 1400));
  const when = new Date(s.time).toLocaleString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return (
    <figure className="mt-2">
      <a href={big} target="_blank" rel="noopener noreferrer" className="relative block aspect-square overflow-hidden border border-line bg-surface" title="Open full size">
        {!loaded && <span className="absolute inset-0 animate-pulse bg-surface" />}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`${m.platform} photo of ${place}, ${when} UTC`} onLoad={() => setLoaded(true)} className={`h-full w-full object-cover transition-opacity duration-500 ${loaded ? "opacity-100" : "opacity-0"}`} />
        <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent/90 shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />
        <span className="absolute left-2 top-2 bg-void/80 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.16em] text-accent backdrop-blur">◆ Real photo · this pass</span>
        <span className="absolute bottom-2 right-2 bg-void/80 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-2 backdrop-blur">10 km · N↑</span>
      </a>
      <figcaption className="mt-1.5 flex flex-wrap justify-between gap-x-3 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-4">
        <span>
          {m.label} · {when} UTC · {m.pixel} m pixels
          {s.cloud != null ? ` · scene ${Math.round(s.cloud)}% cloud` : ""}
        </span>
        <span>{m.platform.startsWith("Sentinel") ? "Copernicus / ESA" : "USGS / NASA"} via Planetary Computer</span>
      </figcaption>
    </figure>
  );
}
