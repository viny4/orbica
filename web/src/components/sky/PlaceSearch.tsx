"use client";

// Pick a place: search (OpenStreetMap Nominatim, debounced to respect its
// 1-request-per-second policy), the browser's location, or a preset. Presets
// are launch sites, the places most of this site's stories start from.

import { useEffect, useRef, useState } from "react";
import type { Place } from "@/lib/sky/passes";
import { LOCATION_NOTE, reportLocation } from "@/hooks/useAnalytics";

export const PRESETS: Place[] = [
  { name: "Sriharikota", lat: 13.7199, lng: 80.2304 },
  { name: "Cape Canaveral", lat: 28.4889, lng: -80.5778 },
  { name: "Baikonur", lat: 45.965, lng: 63.305 },
  { name: "Kourou", lat: 5.236, lng: -52.768 },
];

const SURPRISE: Place[] = [
  { name: "Chennai", lat: 13.0827, lng: 80.2707 },
  { name: "Tokyo", lat: 35.6762, lng: 139.6503 },
  { name: "Reykjavík", lat: 64.1466, lng: -21.9426 },
  { name: "Nairobi", lat: -1.2921, lng: 36.8219 },
  { name: "Buenos Aires", lat: -34.6037, lng: -58.3816 },
  { name: "Sydney", lat: -33.8688, lng: 151.2093 },
  { name: "Mount Everest", lat: 27.9881, lng: 86.925 },
  { name: "Antarctica, McMurdo", lat: -77.8419, lng: 166.6863 },
];

type Hit = { display_name: string; lat: string; lon: string; name?: string };

/** "12.6841, 79.9836" (or with spaces / a semicolon) → a place at those coordinates. */
export function parseCoords(q: string): Place | null {
  const m = q.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,; ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat: +lat.toFixed(4), lng: +lng.toFixed(4), name: `${lat.toFixed(4)}, ${lng.toFixed(4)}` };
}

export function PlaceSearch({ onPick, compact = false }: { onPick: (p: Place) => void; compact?: boolean }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const [locErr, setLocErr] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const input = useRef<HTMLInputElement>(null);

  // "/" focuses the search, like most search-first tools.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT") {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    clearTimeout(timer.current);
    const coords = parseCoords(q);
    if (coords) {
      setHits([{ display_name: `Use coordinates ${coords.name}`, lat: String(coords.lat), lon: String(coords.lng), name: coords.name }]);
      return;
    }
    if (q.trim().length < 3) {
      setHits([]);
      return;
    }
    timer.current = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(q.trim())}`, {
          headers: { Accept: "application/json" },
        });
        setHits(r.ok ? ((await r.json()) as Hit[]) : []);
      } catch {
        setHits([]);
      } finally {
        setBusy(false);
      }
    }, 600);
    return () => clearTimeout(timer.current);
  }, [q]);

  const pick = (p: Place) => {
    setQ("");
    setHits([]);
    onPick(p);
  };

  const useMine = () => {
    setLocErr(null);
    if (!navigator.geolocation) return setLocErr("Location isn't available in this browser.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        reportLocation(pos.coords.latitude, pos.coords.longitude);
        pick({ name: "Your location", lat: +pos.coords.latitude.toFixed(4), lng: +pos.coords.longitude.toFixed(4) });
      },
      () => setLocErr("Location permission was denied."),
      { timeout: 10_000, maximumAge: 600_000 },
    );
  };

  return (
    <div>
      {!compact && (
        <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">
          01 <span className="text-ink-4">/</span> <span className="text-ink-3">Place</span>
        </p>
      )}
      <div className="relative flex items-stretch border-b border-line-strong">
        <label className="flex flex-1 items-center gap-3 py-3">
          <span aria-hidden className="text-ink-4">⌕</span>
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search a place or type lat, lng"
            aria-label="Search a place"
            className="w-full bg-transparent font-mono text-base tracking-wide text-ink outline-none placeholder:text-ink-4"
          />
          <kbd className="hidden border border-line-strong px-1.5 font-mono text-[10px] text-ink-3 sm:inline">/</kbd>
        </label>
        <button type="button" onClick={useMine} className="ml-3 border-l border-line pl-3 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-2 hover:text-accent">
          ⌖ Use my location
        </button>
        {(hits.length > 0 || busy) && (
          <ul className="absolute left-0 right-0 top-full z-20 max-h-72 overflow-auto border border-line-strong bg-surface-2">
            {busy && hits.length === 0 && <li className="px-3 py-2 font-mono text-xs text-ink-3">Searching…</li>}
            {hits.map((h) => (
              <li key={`${h.lat},${h.lon}`}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-sm text-ink-2 hover:bg-surface-3 hover:text-ink"
                  onClick={() => pick({ name: h.name || h.display_name.split(",")[0], lat: +(+h.lat).toFixed(4), lng: +(+h.lon).toFixed(4) })}
                >
                  {h.display_name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {locErr ? (
        <p className="mt-2 text-xs text-danger">{locErr}</p>
      ) : (
        <p className="mt-2 text-[11px] text-ink-4">{LOCATION_NOTE}</p>
      )}

      {!compact && (
        <>
          <p className="mb-2 mt-7 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">
            02 / <span className="text-ink-3">Or try a launch site</span>
          </p>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button key={p.name} type="button" onClick={() => pick(p)} className="border border-line-strong px-3 py-2 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-2 hover:border-ink/60 hover:text-ink">
                {p.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => pick(SURPRISE[Math.floor(Math.random() * SURPRISE.length)])}
              className="border border-accent/50 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.18em] text-accent hover:bg-accent/10"
            >
              Surprise me
            </button>
          </div>
        </>
      )}
    </div>
  );
}
