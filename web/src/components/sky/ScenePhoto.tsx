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
import { SPOT_LABEL, spotCloud, type SpotCloud } from "@/lib/sky/spotCloud";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { PushbroomReveal } from "./PushbroomReveal";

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

type State = { k: "loading" } | { k: "found"; scene: Scene } | { k: "none"; reason: "night" | "future" | "pending" | "missed" } | { k: "error" };

export function ScenePhoto({
  norad,
  t,
  lat,
  lng,
  place,
  daylight = true,
  heading = 195,
  onClearest,
  replay = null,
  onPickPhoto,
}: {
  norad: number;
  t: number;
  lat: number;
  lng: number;
  place: string;
  daylight?: boolean;
  /** Ground-track heading at the pass (compass degrees): the scan runs this way. */
  heading?: number;
  /** Jump to the clearest recent photo of the place (shown when this one is clouded at the spot). */
  onClearest?: () => void;
  /** The replay clock: while it plays toward the capture, the photo waits and develops at the moment of capture. */
  replay?: { simTime: number; playing: boolean } | null;
  /** Replay another photo's pass (from the full-screen viewer). */
  onPickPhoto?: (p: PlacePhoto) => void;
}) {
  const m = MISSIONS[norad];
  const [state, setState] = useState<State>({ k: "loading" });
  const [viewer, setViewer] = useState<{ photos: PlacePhoto[]; index: number } | null>(null);
  const [spot, setSpot] = useState<SpotCloud | null>(null);

  useEffect(() => {
    if (!m) return;
    setSpot(null);
    // these cameras only record the sunlit side; a night pass never has a photo
    if (!daylight) {
      setState({ k: "none", reason: "night" });
      return;
    }
    if (t > Date.now()) {
      setState({ k: "none", reason: "future" });
      return;
    }
    setState({ k: "loading" });
    let gone = false;
    findScene(norad, t, lat, lng)
      .then((scene) => {
        if (gone) return;
        if (scene) {
          setState({ k: "found", scene });
          spotCloud(m.collection, scene.id, lat, lng).then((c) => !gone && setSpot(c));
        }
        // archives publish hours to a few days after capture
        else setState({ k: "none", reason: Date.now() - t < 3 * 86_400_000 ? "pending" : "missed" });
      })
      .catch(() => !gone && setState({ k: "error" }));
    return () => {
      gone = true;
    };
  }, [m, norad, t, lat, lng, daylight]);

  if (!m) return null;

  if (state.k !== "found") {
    const msg =
      state.k === "loading"
        ? "Searching the public archive for this pass's photo…"
        : state.k === "error"
          ? "The image archive didn't answer. Try again in a moment."
          : state.reason === "night"
            ? `This pass is at night. ${m.platform} only photographs the ground in daylight, so there's no photo of ${place} from it. Pick a daytime pass (morning, around 10:30 local) in the Passes tab.`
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
  const when = new Date(s.time).toLocaleString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const clouded = spot?.verdict === "cloud" || spot?.verdict === "shadow";
  const tc = Date.parse(s.time);
  const holdMs = replay?.playing && replay.simTime < tc && tc - replay.simTime < 20 * 60_000 ? tc - replay.simTime : null;
  return (
    <figure className="mt-2">
      <div className="relative aspect-square border border-line">
        <PushbroomReveal key={src} src={src} alt={`${m.platform} photo of ${place}, ${when} UTC`} headingDeg={heading} lines={(HALF_KM * 2000) / m.pixel} dim={clouded} holdMs={holdMs}>
          <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent/90 shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />
          <span className="absolute left-2 top-2 bg-void/80 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.16em] text-accent backdrop-blur">◆ Real photo · this pass</span>
          <button
            type="button"
            title="View full screen"
            aria-label="View full screen"
            onClick={() => {
              const self: PlacePhoto = { norad, id: s.id, t: tc, cloud: s.cloud };
              const open = (list: PlacePhoto[]) => {
                const all = list.some((x) => x.id === s.id) ? list : [self, ...list].sort((a, b) => b.t - a.t);
                setViewer({ photos: all, index: Math.max(0, all.findIndex((x) => x.id === s.id)) });
              };
              latestPhotos(lat, lng).then(open, () => open([]));
            }}
            className="absolute right-2 top-2 bg-void/80 px-1.5 py-0.5 font-mono text-[10px] text-ink-2 backdrop-blur hover:text-accent"
          >
            ⤢
          </button>
          <span className="absolute bottom-2 right-2 bg-void/80 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-2 backdrop-blur">10 km · N↑</span>
        </PushbroomReveal>
      </div>
      <figcaption className="mt-1.5 flex flex-wrap justify-between gap-x-3 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-4">
        <span>
          {m.label} · {when} UTC · {m.pixel} m pixels
          {s.cloud != null ? ` · scene ${Math.round(s.cloud)}% cloud` : ""}
        </span>
        <span>{m.platform.startsWith("Sentinel") ? "Copernicus / ESA" : "USGS / NASA"} via Planetary Computer</span>
      </figcaption>
      {spot && spot.verdict !== "unknown" && (
        <p className={`mt-2 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] ${clouded ? "text-amber-300" : "text-ink-2"}`}>
          <span className={`inline-block h-2 w-2 ${clouded ? "bg-amber-300" : spot.verdict === "clear" ? "bg-ink-2" : "border border-ink-3"}`} />
          {SPOT_LABEL[spot.verdict]}
          {spot.clear != null && <span className="text-ink-4">· {Math.round(spot.clear * 100)}% ground visible in 1 km</span>}
        </p>
      )}
      {clouded && onClearest && (
        <button type="button" onClick={onClearest} className="mt-2 w-full bg-accent px-3 py-2.5 font-mono text-[11px] uppercase tracking-[0.18em] text-void hover:brightness-110">
          See the clearest look
        </button>
      )}
      {viewer && (
        <PhotoViewer
          photos={viewer.photos}
          start={viewer.index}
          lat={lat}
          lng={lng}
          place={place}
          tz="UTC"
          onClose={() => setViewer(null)}
          onReplay={
            onPickPhoto &&
            ((p) => {
              setViewer(null);
              onPickPhoto(p);
            })
          }
        />
      )}
    </figure>
  );
}

/** The most recent photo of the place that is clear at the exact spot (else the
 *  clearest one found), from the last month of archive scenes. */
export async function clearestPhoto(lat: number, lng: number): Promise<PlacePhoto | null> {
  const photos = await latestPhotos(lat, lng);
  // check the least cloudy scenes first; a handful of tiny requests
  const pool = [...photos].sort((a, b) => (a.cloud ?? 50) - (b.cloud ?? 50)).slice(0, 8);
  const scored = await Promise.all(pool.map(async (p) => ({ p, c: await spotCloud(MISSIONS[p.norad].collection, p.id, lat, lng) })));
  const clear = scored.filter((x) => x.c.verdict === "clear").sort((a, b) => b.p.t - a.p.t)[0];
  if (clear) return clear.p;
  return scored.sort((a, b) => (b.c.clear ?? 0) - (a.c.clear ?? 0))[0]?.p ?? null;
}

// ── The latest real photos of a place ───────────────────────────────────────
// Photos only exist for past passes of the imaging satellites above, and each
// one comes round only every few days, so a plain pass list rarely lands on
// one. This searches the archive directly for the most recent shots of the
// place; picking one jumps to that pass and replays it, photo and all.

export interface PlacePhoto {
  norad: number;
  id: string;
  t: number;
  cloud: number | null;
}

const PHOTO_DAYS = 30; // matches the longest pass history the page calculates
const photosCache = new Map<string, Promise<PlacePhoto[]>>();

export function latestPhotos(lat: number, lng: number): Promise<PlacePhoto[]> {
  const key = `${lat.toFixed(3)}|${lng.toFixed(3)}|${Math.floor(Date.now() / 3_600_000)}`;
  const hit = photosCache.get(key);
  if (hit) return hit;
  const byPlatform = new Map(Object.entries(MISSIONS).map(([n, m]) => [m.platform.toLowerCase(), Number(n)]));
  const d = 0.0005;
  const p = fetch(STAC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      collections: ["sentinel-2-l2a", "landsat-c2-l2"],
      bbox: [lng - d, lat - d, lng + d, lat + d],
      datetime: `${new Date(Date.now() - PHOTO_DAYS * 86_400_000).toISOString()}/${new Date().toISOString()}`,
      limit: 40,
      sortby: [{ field: "datetime", direction: "desc" }],
      query: { "eo:cloud_cover": { lt: 80 } },
    }),
  })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((j: { features?: { id: string; properties: Record<string, unknown> }[] }) => {
      const out: PlacePhoto[] = [];
      for (const f of j.features ?? []) {
        const norad = byPlatform.get(String(f.properties.platform ?? "").toLowerCase());
        if (!norad) continue;
        const t = Date.parse(String(f.properties.datetime));
        // Landsat cuts one pass into overlapping scenes: keep one per pass
        if (out.some((o) => o.norad === norad && Math.abs(o.t - t) < 10 * 60_000)) continue;
        const cloud = f.properties["eo:cloud_cover"];
        out.push({ norad, id: f.id, t, cloud: typeof cloud === "number" ? cloud : null });
      }
      return out;
    });
  p.catch(() => photosCache.delete(key));
  photosCache.set(key, p);
  return p;
}

export function LatestPhotos({ lat, lng, place, tz, busy, onPick }: { lat: number; lng: number; place: string; tz: string; busy: boolean; onPick: (p: PlacePhoto) => void }) {
  const [photos, setPhotos] = useState<PlacePhoto[] | null | "error">(null);
  const [viewing, setViewing] = useState<number | null>(null);
  useEffect(() => {
    let gone = false;
    setPhotos(null);
    latestPhotos(lat, lng)
      .then((p) => !gone && setPhotos(p))
      .catch(() => !gone && setPhotos("error"));
    return () => {
      gone = true;
    };
  }, [lat, lng]);

  return (
    <section className="mb-4">
      <p className="mb-2 flex items-baseline justify-between font-mono text-[10px] uppercase tracking-[0.18em] text-ink-3">
        <span>Real photos of {place} · last {PHOTO_DAYS} days</span>
        {busy ? (
          <span className="animate-pulse text-ink-4">finding pass…</span>
        ) : (
          Array.isArray(photos) &&
          photos.length > 0 && (
            <button type="button" onClick={() => setViewing(0)} className="text-ink-2 hover:text-accent">
              View all {photos.length} ⤢
            </button>
          )
        )}
      </p>
      {viewing != null && Array.isArray(photos) && (
        <PhotoViewer
          photos={photos}
          start={viewing}
          lat={lat}
          lng={lng}
          place={place}
          tz={tz}
          onClose={() => setViewing(null)}
          onReplay={(p) => {
            setViewing(null);
            onPick(p);
          }}
        />
      )}
      {photos === null ? (
        <div className="grid grid-cols-3 gap-1.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="aspect-square animate-pulse border border-line bg-surface/40" />
          ))}
        </div>
      ) : photos === "error" ? (
        <p className="border border-line px-3 py-2 text-xs text-ink-3">The image archive didn&apos;t answer. Try again in a moment.</p>
      ) : photos.length === 0 ? (
        <p className="border border-line px-3 py-2 text-xs text-ink-3">No clear-enough Sentinel-2 or Landsat photo of {place} in the last {PHOTO_DAYS} days.</p>
      ) : (
        <ul className="grid grid-cols-3 gap-1.5">
          {photos.slice(0, 6).map((p) => (
            <PhotoThumb key={p.id} p={p} lat={lat} lng={lng} tz={tz} onPick={() => onPick(p)} />
          ))}
        </ul>
      )}
      <p className="mt-1.5 text-[10px] leading-relaxed text-ink-4">Tap a photo to replay that pass and watch the camera scan {place}. &ldquo;Clear here&rdquo; reads the archive&apos;s own cloud mask in the 1 km around {place}, not the whole scene.</p>
    </section>
  );
}

function PhotoThumb({ p, lat, lng, tz, onPick }: { p: PlacePhoto; lat: number; lng: number; tz: string; onPick: () => void }) {
  const m = MISSIONS[p.norad];
  const [loaded, setLoaded] = useState(false);
  const [spot, setSpot] = useState<SpotCloud | null>(null);
  useEffect(() => {
    let gone = false;
    spotCloud(m.collection, p.id, lat, lng).then((c) => !gone && setSpot(c));
    return () => {
      gone = true;
    };
  }, [m.collection, p.id, lat, lng]);
  const when = new Date(p.t).toLocaleDateString("en-GB", { timeZone: tz, day: "numeric", month: "short" });
  return (
    <li>
      <button type="button" onClick={onPick} className="group relative block aspect-square w-full overflow-hidden border border-line bg-surface text-left hover:border-accent" title={`Replay ${m.platform} on ${when}`}>
        {!loaded && <span className="absolute inset-0 animate-pulse bg-surface" />}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={viaCache(renderUrl(m, p.id, lat, lng, 240))} alt={`${m.platform} photo, ${when}`} loading="lazy" onLoad={() => setLoaded(true)} className={`h-full w-full object-cover transition duration-500 group-hover:scale-105 ${loaded ? "opacity-100" : "opacity-0"}`} />
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-void/90 to-transparent px-1.5 pb-1 pt-4 font-mono text-[8px] uppercase leading-tight tracking-[0.1em] text-ink">
          {m.platform.replace("landsat-", "Landsat ")}
          <br />
          <span className="text-ink-3">
            {when}
            {spot && spot.verdict !== "unknown" ? (
              <span className={spot.verdict === "clear" ? "text-ink-2" : "text-amber-300"}> · {spot.verdict === "clear" ? "clear here" : spot.verdict === "cirrus" ? "haze here" : "cloud here"}</span>
            ) : p.cloud != null ? (
              ` · ${Math.round(p.cloud)}% cl`
            ) : (
              ""
            )}
          </span>
        </span>
        <span className="absolute right-1 top-1 bg-void/80 px-1 font-mono text-[8px] text-accent opacity-0 transition-opacity group-hover:opacity-100">▶</span>
      </button>
    </li>
  );
}

// ── Full-screen viewer ──────────────────────────────────────────────────────
// Every recent archive photo of the place, one at a time: ← / → to step, Esc
// to close, each developing with the pushbroom scan and its cloud-at-spot
// verdict; "Replay this pass" jumps to the pass that took it.

function PhotoViewer({
  photos,
  start,
  lat,
  lng,
  place,
  tz,
  onClose,
  onReplay,
}: {
  photos: PlacePhoto[];
  start: number;
  lat: number;
  lng: number;
  place: string;
  tz: string;
  onClose: () => void;
  onReplay?: (p: PlacePhoto) => void;
}) {
  const [i, setI] = useState(start);
  const [spot, setSpot] = useState<SpotCloud | null>(null);
  const p = photos[i];
  const m = p ? MISSIONS[p.norad] : null;
  const n = photos.length;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setI((v) => (v + 1) % n);
      if (e.key === "ArrowLeft") setI((v) => (v - 1 + n) % n);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [n, onClose]);

  useEffect(() => {
    if (!p || !m) return;
    let gone = false;
    setSpot(null);
    spotCloud(m.collection, p.id, lat, lng).then((c) => !gone && setSpot(c));
    return () => {
      gone = true;
    };
  }, [p, m, lat, lng]);

  if (!p || !m || typeof document === "undefined") return null;
  const when = new Date(p.t).toLocaleString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const src = viaCache(renderUrl(m, p.id, lat, lng, 1400));
  const clouded = spot?.verdict === "cloud" || spot?.verdict === "shadow";
  const step = (d: number) => setI((v) => (v + d + n) % n);

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Photos of ${place}`} className="fixed inset-0 z-[200] flex flex-col bg-void/95 backdrop-blur" onClick={onClose}>
      <div className="flex items-center gap-3 border-b border-line px-4 py-3 font-mono text-[11px] uppercase tracking-[0.16em]" onClick={(e) => e.stopPropagation()}>
        <span className="text-accent">◆</span>
        <span className="text-ink">{m.label}</span>
        <span className="text-ink-3">
          {when} {tz === "UTC" ? "UTC" : ""}
        </span>
        <span className="ml-auto tabular-nums text-ink-3">
          {i + 1} / {n}
        </span>
        <button type="button" onClick={onClose} aria-label="Close" className="px-2 text-ink-2 hover:text-accent">
          ✕
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center gap-3 p-4">
        {n > 1 && (
          <button type="button" aria-label="Previous photo" onClick={(e) => (e.stopPropagation(), step(-1))} className="grid h-10 w-10 shrink-0 place-items-center border border-line text-ink-2 hover:border-accent hover:text-accent">
            ‹
          </button>
        )}
        <div className="relative aspect-square h-full max-h-[78vh] max-w-full border border-line" onClick={(e) => e.stopPropagation()}>
          <PushbroomReveal key={src} src={src} alt={`${m.platform} photo of ${place}, ${when}`} headingDeg={195} lines={(HALF_KM * 2000) / m.pixel} dim={clouded}>
            <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent/90 shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />
            <span className="absolute bottom-2 right-2 bg-void/80 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-2">10 km · N↑</span>
          </PushbroomReveal>
        </div>
        {n > 1 && (
          <button type="button" aria-label="Next photo" onClick={(e) => (e.stopPropagation(), step(1))} className="grid h-10 w-10 shrink-0 place-items-center border border-line text-ink-2 hover:border-accent hover:text-accent">
            ›
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-4 py-3 font-mono text-[10px] uppercase tracking-[0.16em]" onClick={(e) => e.stopPropagation()}>
        <span className={clouded ? "text-amber-300" : "text-ink-2"}>{spot && spot.verdict !== "unknown" ? SPOT_LABEL[spot.verdict] : "Reading the cloud mask…"}</span>
        {p.cloud != null && <span className="text-ink-4">Scene {Math.round(p.cloud)}% cloud</span>}
        <span className="text-ink-4">{m.platform.startsWith("Sentinel") ? "Copernicus / ESA" : "USGS / NASA"} via Planetary Computer</span>
        <a href={src} target="_blank" rel="noopener noreferrer" className="ml-auto text-ink-2 hover:text-accent">
          ↓ Full size
        </a>
        {onReplay && (
          <button type="button" onClick={() => onReplay(p)} className="bg-accent px-3 py-1.5 text-void hover:brightness-110">
            ▶ Replay this pass
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
