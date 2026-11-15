"use client";

// Every launch site on a night-lights globe, sized by how often it has
// launched. Hover to identify a site; click to open it.

import maplibregl, { type Map as MLMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export interface SiteDot {
  id: string;
  name: string;
  lat: number;
  lng: number;
  flown: number;
  upcoming: number;
  country_code: string | null;
}

const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";

export default function SitesMap({ sites }: { sites: SiteDot[] }) {
  const box = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [hover, setHover] = useState<{ s: SiteDot; x: number; y: number } | null>(null);
  const byId = useRef(new Map(sites.map((s) => [s.id, s])));

  useEffect(() => {
    if (!box.current) return;
    const map: MLMap = new maplibregl.Map({
      container: box.current,
      center: [30, 25],
      zoom: 1.4,
      minZoom: 0.8,
      maxZoom: 9,
      attributionControl: false,
      style: {
        version: 8,
        projection: { type: "globe" },
        sky: { "sky-color": "#05080d", "horizon-color": "#1e3a5f", "fog-color": "#05080d", "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7, 0] },
        sources: {
          night: { type: "raster", tiles: [`${GIBS}/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png`], tileSize: 256, maxzoom: 8, attribution: "NASA Black Marble (GIBS)" },
          sites: {
            type: "geojson",
            data: {
              type: "FeatureCollection",
              features: sites.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng)).map((s) => ({ type: "Feature", id: s.id as unknown as number, properties: { id: s.id, n: s.flown, up: s.upcoming }, geometry: { type: "Point", coordinates: [s.lng, s.lat] } })),
            },
          },
        },
        layers: [
          { id: "bg", type: "background", paint: { "background-color": "#05080d" } },
          { id: "night", type: "raster", source: "night", paint: { "raster-brightness-min": 0.02, "raster-contrast": 0.15 } },
          {
            id: "glow",
            type: "circle",
            source: "sites",
            filter: [">", ["get", "n"], 0],
            paint: { "circle-radius": ["interpolate", ["linear"], ["sqrt", ["get", "n"]], 1, 6, 40, 36], "circle-color": "#7cc4ff", "circle-opacity": 0.12, "circle-blur": 0.6 },
          },
          {
            id: "dots",
            type: "circle",
            source: "sites",
            paint: {
              "circle-radius": ["interpolate", ["linear"], ["sqrt", ["get", "n"]], 0, 2.5, 1, 3, 40, 14],
              "circle-color": ["case", [">", ["get", "up"], 0], "#7cc4ff", [">", ["get", "n"], 0], "rgb(242 245 248)", "rgb(242 245 248 / 0.4)"],
              "circle-opacity": 0.9,
              "circle-stroke-color": "#05080d",
              "circle-stroke-width": 1,
            },
          },
        ],
      },
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.scrollZoom.disable(); // the page scrolls; zoom with the buttons or a pinch
    map.on("mousemove", "dots", (e) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      const s = id ? byId.current.get(id) : undefined;
      map.getCanvas().style.cursor = s ? "pointer" : "";
      setHover(s ? { s, x: e.point.x, y: e.point.y } : null);
    });
    map.on("mouseleave", "dots", () => {
      map.getCanvas().style.cursor = "";
      setHover(null);
    });
    map.on("click", "dots", (e) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      if (id) router.push(`/launch-sites/${id}`);
    });
    return () => map.remove();
  }, [sites, router]);

  return (
    <div className="relative h-[520px] overflow-hidden border border-line bg-[#05080d] max-sm:h-[380px]">
      <div ref={box} style={{ position: "absolute", inset: 0 }} role="application" aria-label="Globe of launch sites" />
      {hover && (
        <div className="pointer-events-none absolute z-10 border border-line-strong bg-void/90 px-3 py-2 text-sm shadow-xl backdrop-blur" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <p className="text-ink">{hover.s.name}</p>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
            {hover.s.flown.toLocaleString("en-US")} launches{hover.s.upcoming ? ` · ${hover.s.upcoming} scheduled` : ""} · click to open
          </p>
        </div>
      )}
      <div className="pointer-events-none absolute bottom-3 left-3 border border-line bg-void/80 px-3 py-2 font-mono text-[10px] text-ink-3 backdrop-blur">
        <span className="mr-3 inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-ink" /> launched</span>
        <span className="mr-3 inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-accent" /> launch scheduled</span>
        <span>bigger = more launches</span>
      </div>
    </div>
  );
}
