"use client";

// A place from space, one year at a time: the clearest Sentinel-2 photo of
// the same 10 km square for every year since 2016, from the public archive
// (Microsoft Planetary Computer). Loads only when asked: about a dozen
// searches and photos. Idea after Watched (github.com/dev-Armaan/satellites, MIT).

import { viaCache } from "@/lib/sky/imgCache";
import { useEffect, useRef, useState } from "react";

const STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search";
const RENDER = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox";
const FIRST_YEAR = 2016;
const HALF_KM = 5;

interface Frame {
  year: number;
  id: string;
  time: string;
  cloud: number;
  src: string;
}

function box(lat: number, lng: number) {
  const dLat = HALF_KM / 111.32;
  const dLng = HALF_KM / (111.32 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map((v) => v.toFixed(5)).join(",");
}

// the clearest scenes of a year at the point; the MGRS tile that most years
// share is preferred so the square never falls on a scene edge
async function yearScenes(year: number, lat: number, lng: number, signal: AbortSignal) {
  const d = 0.0005;
  const end = Math.min(Date.now(), Date.UTC(year + 1, 0, 1) - 1);
  const q = new URLSearchParams({
    collections: "sentinel-2-l2a",
    bbox: [lng - d, lat - d, lng + d, lat + d].join(","),
    datetime: `${year}-01-01T00:00:00Z/${new Date(end).toISOString()}`,
    "filter-lang": "cql2-text",
    filter: "eo:cloud_cover<20",
    sortby: "+eo:cloud_cover",
    limit: "6",
  });
  const r = await fetch(`${STAC}?${q}`, { signal });
  if (!r.ok) return [];
  const j = (await r.json()) as { features?: { id: string; properties: Record<string, unknown> }[] };
  return (j.features ?? []).map((f) => ({ year, id: f.id, time: String(f.properties.datetime), cloud: Number(f.properties["eo:cloud_cover"] ?? 0), tile: f.id.match(/_T(\w{5})_/)?.[1] ?? "" }));
}

export function TimeLapse({ lat, lng, place }: { lat: number; lng: number; place: string }) {
  const [on, setOn] = useState(false);
  const [frames, setFrames] = useState<Frame[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [ready, setReady] = useState<Set<string>>(new Set());
  const timer = useRef<number | null>(null);

  // a new place resets everything
  useEffect(() => {
    setOn(false);
    setFrames(null);
    setFailed(false);
    setI(0);
    setReady(new Set());
  }, [lat, lng]);

  useEffect(() => {
    if (!on) return;
    const ctl = new AbortController();
    const years = Array.from({ length: new Date().getUTCFullYear() - FIRST_YEAR + 1 }, (_, k) => FIRST_YEAR + k);
    Promise.all(years.map((y) => yearScenes(y, lat, lng, ctl.signal).catch(() => [])))
      .then((all) => {
        const count = new Map<string, number>();
        all.flat().forEach((s) => count.set(s.tile, (count.get(s.tile) ?? 0) + 1));
        const main = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        const bbox = box(lat, lng);
        const out: Frame[] = [];
        for (const list of all) {
          const pick = list.find((s) => s.tile === main) ?? list[0];
          if (pick) out.push({ ...pick, src: viaCache(`${RENDER}/${bbox}/640x640.jpg?collection=sentinel-2-l2a&item=${encodeURIComponent(pick.id)}&assets=visual&asset_bidx=visual%7C1,2,3&nodata=0`) });
        }
        setFrames(out);
        setI(0);
        if (!out.length) setFailed(true);
      })
      .catch(() => !ctl.signal.aborted && setFailed(true));
    return () => ctl.abort();
  }, [on, lat, lng]);

  // preload every frame so the loop doesn't flicker
  useEffect(() => {
    frames?.forEach((f) => {
      const img = new Image();
      img.onload = () => setReady((s) => new Set(s).add(f.src));
      img.src = f.src;
    });
  }, [frames]);

  const allReady = !!frames?.length && frames.every((f) => ready.has(f.src));
  useEffect(() => {
    if (!frames?.length || !playing || !allReady) return;
    timer.current = window.setInterval(() => setI((k) => (k + 1) % frames.length), 900);
    return () => {
      if (timer.current) window.clearInterval(timer.current);
    };
  }, [frames, playing, allReady]);

  if (!on) {
    return (
      <button type="button" onClick={() => setOn(true)} className="group block w-full border border-line bg-surface/40 p-4 text-left transition-colors hover:border-accent/60">
        <span className="block text-sm text-ink group-hover:text-accent">▶ Watch {place} change since {FIRST_YEAR}</span>
        <span className="mt-1 block text-xs leading-relaxed text-ink-3">The clearest Sentinel-2 photo of the same 10 km square, one for every year.</span>
      </button>
    );
  }
  if (failed) return <p className="border border-line p-4 text-xs text-ink-3">No clear Sentinel-2 photos of {place} were found in the archive.</p>;
  if (!frames || !allReady) {
    return (
      <div className="grid aspect-square place-items-center border border-line bg-surface/40 text-xs text-ink-3">
        <p className="animate-pulse">{frames ? `Loading ${ready.size} of ${frames.length} years…` : "Finding the clearest photo of each year…"}</p>
      </div>
    );
  }

  const f = frames[Math.min(i, frames.length - 1)];
  const when = new Date(f.time).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  return (
    <figure>
      <div className="relative aspect-square overflow-hidden border border-line bg-surface">
        {frames.map((fr, k) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={fr.src} src={fr.src} alt={k === i ? `${place} from space, ${when}` : ""} aria-hidden={k !== i} className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${k === i ? "opacity-100" : "opacity-0"}`} />
        ))}
        <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent/90 shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />
        <span className="absolute left-2 top-2 bg-void/80 px-2 py-1 font-mono text-2xl font-light tabular-nums text-ink backdrop-blur">{f.year}</span>
        <span className="absolute bottom-2 right-2 bg-void/80 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-2 backdrop-blur">10 km · N↑</span>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <button type="button" onClick={() => setPlaying((p) => !p)} className="w-16 shrink-0 border border-line-strong px-2 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-2 hover:text-accent" aria-label={playing ? "Pause" : "Play"}>
          {playing ? "❚❚ Pause" : "▶ Play"}
        </button>
        <input
          type="range"
          min={0}
          max={frames.length - 1}
          value={i}
          onChange={(e) => {
            setPlaying(false);
            setI(Number(e.target.value));
          }}
          aria-label="Year"
          className="w-full accent-[rgb(124_196_255)]"
        />
      </div>
      <figcaption className="mt-1.5 flex flex-wrap justify-between gap-x-3 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-4">
        <span>
          {f.id.slice(0, 3).replace("S2", "Sentinel-2")} · {when} · {Math.round(f.cloud)}% cloud · 10 m pixels
        </span>
        <span>Copernicus / ESA via Planetary Computer</span>
      </figcaption>
    </figure>
  );
}
