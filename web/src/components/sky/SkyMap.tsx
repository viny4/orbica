"use client";

// The Your Sky map: real Sentinel-2 imagery (EOX "s2cloudless") with place
// labels, the observer as a labelled pin, every object above the observer's
// horizon as a dot (hover to identify, click to select), and for the selected
// satellite its ground track (past solid, future dashed), current position,
// the line of sight while it's up, the arc of the selected pass with rise /
// highest / set marks, and rings showing where that satellite would stand 10°,
// 30° and 60° above the horizon, so "overhead or just over the horizon" is
// visible at a glance.
//
// Loaded on demand (plain import()), never during server render.

import maplibregl, { type GeoJSONSource, type Map as MLMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { lazyClient } from "@/lib/lazyClient";
import { subSolarPoint, sunElevation } from "@/lib/sky/sun";

const IssIcon = lazyClient(() => import("./IssIcon"));

export interface MapSat {
  norad: number;
  lat: number;
  lng: number;
  elevation: number;
  altKm: number;
}

export interface MapSelection {
  norad: number;
  /** Callout text next to the satellite, e.g. name and altitude. */
  title: string;
  subtitle: string;
  /** Direction of travel over the ground, degrees clockwise from north. */
  heading: number;
  altKm: number;
  /** Camera strip edges at this moment (imagers), for the 3D coverage fan. */
  fan: { left: [number, number]; right: [number, number] } | null;
  /** Ground strip the camera covers during the pass (closed ring), for imagers. */
  swath: [number, number][] | null;
  /** Point of closest approach + track direction there, for the 3D camera. */
  focus: { lng: number; lat: number; bearing: number } | null;
  lat: number;
  lng: number;
  elevation: number;
  /** Ground track [lng, lat], continuous (longitudes unwrapped). */
  past: [number, number][];
  future: [number, number][];
  /** The selected pass's above-horizon arc, if a pass is selected. */
  arc: [number, number][] | null;
  marks: { kind: "rise" | "max" | "set"; lng: number; lat: number; label: string }[];
  /** Ring radii (km) where this satellite would appear 10°, 30°, 60° up. */
  rings: { elevation: number; km: number }[];
}

export interface SkyMapProps {
  observer: { lat: number; lng: number; name: string };
  sats: MapSat[];
  selection: MapSelection | null;
  hovered: number | null;
  onHover: (norad: number | null, point: { x: number; y: number } | null) => void;
  onSelect: (norad: number) => void;
  onMapClick: (lat: number, lng: number, point: { x: number; y: number }) => void;
  /** Bumped by the parent to re-frame the camera on the current pass / observer. */
  frameKey: string;
  /** Show geostationary / high orbits (a dense belt over the equator). */
  showHigh: boolean;
  /** Night lights (NASA Black Marble), daylight (Sentinel-2) or the real view on a date (NASA VIIRS). */
  basemap: Basemap;
  /** YYYY-MM-DD (UTC) for the "date" basemap. */
  imageryDate: string;
  /** Positions one step ahead (same ids) and the time span, to glide dots between ticks. */
  satsNext: Map<number, MapSat> | null;
  span: { t0: number; t1: number };
  /** Current simulation time (read every frame). */
  getTime: () => number;
  /** Ground-track exploration: hover / click a point on the track or pass arc. */
  onTrackHover?: (lat: number | null, lng: number | null, point: { x: number; y: number } | null) => void;
  onTrackClick?: (lat: number, lng: number, point: { x: number; y: number }) => void;
  /** Keep the camera centred on the selected satellite. */
  follow?: boolean;
  /** A replayed pass's real archive photo of the place, developed onto the map
   *  line by line as the camera's scan line crosses it. */
  acquisition?: Acquisition | null;
  /** The selected satellite's exact position at any time (SGP4), so the map
   *  can move it every animation frame instead of on React updates. */
  positionAt?: ((t: number) => { lat: number; lng: number; altKm: number; heading: number; speedKmS?: number } | null) | null;
  /** Which floating panels cover the map (desktop), for camera framing. */
  covered?: { left: boolean; right: boolean; bottom: boolean };
  /** The user dragged the map (ends "follow"). */
  onUserMove?: () => void;
}

/** Night / twilight regions: for each longitude, the latitude where the Sun's
 *  elevation crosses `threshold`, closed through the dark pole. Returned as
 *  narrow 6° strips: one pole-to-pole polygon wrapping the whole globe is
 *  triangulated wrongly by the globe projection (a black cap across the
 *  planet), narrow strips are not. */
function nightPolygons(t: number, threshold: number): [number, number][][][] {
  const when = new Date(t);
  const sun = subSolarPoint(when);
  const darkPole = sun.lat >= 0 ? -85 : 85;
  const dir = darkPole < 0 ? 1 : -1; // walk from the dark pole towards the Sun
  const edgeAt = (lng: number) => {
    for (let lat = darkPole; dir > 0 ? lat <= 85 : lat >= -85; lat += dir) {
      if (sunElevation(lat, lng, when) > threshold) return lat;
    }
    return -darkPole; // whole meridian dark (polar night)
  };
  const STEP = 2;
  const WIDTH = 6;
  const edges: [number, number][] = [];
  for (let lng = -180; lng <= 180; lng += STEP) edges.push([lng, edgeAt(lng)]);
  const strips: [number, number][][][] = [];
  for (let i = 0; i + 1 < edges.length; i += WIDTH / STEP) {
    const part = edges.slice(i, i + WIDTH / STEP + 1);
    // skip strips that are fully lit (edge at the dark pole)
    if (part.every(([, lat]) => lat === darkPole)) continue;
    const ring: [number, number][] = [[part[0][0], darkPole], ...part, [part[part.length - 1][0], darkPole], [part[0][0], darkPole]];
    strips.push([ring]);
  }
  return strips;
}

export type Basemap = "night" | "day" | "date";
const DEM_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
const ATTR_DEM = 'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">Mapzen / AWS Terrain Tiles</a>';
const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";
const dateTiles = (d: string) => [`${GIBS}/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/${d}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`];

/** Where a typical low-orbit satellite (550 km) stands 10° above the horizon. */
const FOOTPRINT_KM = 1800;

const R = 6371;
const RAD = Math.PI / 180;
const ATTR_IMAGERY =
  'Imagery © <a href="https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9" target="_blank" rel="noopener">Esri, Maxar, Earthstar Geographics</a>';
const ATTR_NASA = 'Imagery: <a href="https://earthdata.nasa.gov/gibs" target="_blank" rel="noopener">NASA GIBS</a> (Black Marble / VIIRS)';
const ATTR_LABELS = 'Labels © <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a>';

/** Circle of `km` around a point, as a closed ring of [lng, lat]. */
function circle(lat: number, lng: number, km: number, n = 128): [number, number][] {
  const d = km / R;
  const p1 = lat * RAD;
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const b = (i / n) * 2 * Math.PI;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
    const l2 = lng * RAD + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    pts.push([l2 / RAD, Math.max(-89.9, Math.min(89.9, p2 / RAD))]);
  }
  // keep the ring continuous around the observer's longitude
  for (let i = 1; i < pts.length; i++) {
    while (pts[i][0] - pts[i - 1][0] > 180) pts[i][0] -= 360;
    while (pts[i][0] - pts[i - 1][0] < -180) pts[i][0] += 360;
  }
  return pts;
}

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });
const line = (coords: [number, number][], props: Record<string, unknown> = {}): GeoJSON.Feature => ({
  type: "Feature",
  properties: props,
  geometry: { type: "LineString", coordinates: coords },
});

/** Elevation → dot colour: low = steel, high = cream, near-zenith = coral. */
const ELEV_COLOR: maplibregl.ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["get", "el"],
  0,
  "#4b5563",
  30,
  "#8a94a3",
  60,
  "#f2f5f8",
  80,
  "#7cc4ff",
];

// One motion curve for every camera move (cubic-bezier(0.6, 0, 0.2, 1)):
// a gentle start, a long confident middle and a soft landing.
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (t: number) => ((ax * t + bx) * t + cx) * t;
  const Y = (t: number) => ((ay * t + by) * t + cy) * t;
  const dX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const d = dX(t);
      if (Math.abs(d) < 1e-6) break;
      t -= (X(t) - x) / d;
    }
    return Y(Math.min(1, Math.max(0, t)));
  };
}
const easeInOut = bezier(0.6, 0, 0.2, 1);
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

export interface Acquisition {
  url: string;
  /** the photo's square [w, s, e, n] */
  box: [number, number, number, number];
  /** when the satellite is abeam the place (closest approach) */
  tc: number;
  /** ground-track direction at tc, unit [east, north] */
  heading: [number, number];
  /** ground speed, km/s */
  vKmS: number;
}

export default function SkyMap({ observer, sats, selection, hovered, onHover, onSelect, onMapClick, frameKey, showHigh, basemap, imageryDate, satsNext, span, getTime, onTrackHover, onTrackClick, follow = false, onUserMove, acquisition = null, covered = { left: true, right: true, bottom: true }, positionAt = null }: SkyMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const observerMarker = useRef<maplibregl.Marker | null>(null);
  const markMarkers = useRef<maplibregl.Marker[]>([]);
  const satMarker = useRef<maplibregl.Marker | null>(null);
  const [modelEl, setModelEl] = useState<HTMLElement | null>(null);
  const fanSvg = useRef<SVGSVGElement | null>(null);
  const selRef = useRef(selection);
  selRef.current = selection;
  const obsLngRef = useRef(observer.lng);
  obsLngRef.current = observer.lng;
  const hoveredRef = useRef<number | null>(null);
  const cb = useRef({ onHover, onSelect, onMapClick, onTrackHover, onTrackClick, onUserMove });
  cb.current = { onHover, onSelect, onMapClick, onTrackHover, onTrackClick, onUserMove };

  // ── create the map once ──
  useEffect(() => {
    if (!box.current) return;
    const map = new maplibregl.Map({
      container: box.current,
      center: [observer.lng, observer.lat],
      // start from space: the camera flies down to the place once the map is ready
      zoom: 1.2,
      minZoom: 0.8,
      maxZoom: 18,
      attributionControl: false,
      // steep enough to look along the curve of the Earth to the horizon
      maxPitch: 85,
      style: {
        version: 8,
        projection: { type: "globe" },
        // the view from orbit: black space above a bright blue limb, with a
        // pale haze over distant land when the camera tilts to the horizon
        sky: {
          // a thin bright limb, but a deep-blue haze: a pale fog glowed like
          // mist over the night side
          "sky-color": "#040b1a",
          "horizon-color": "#8cc8ff",
          "fog-color": "#16304f",
          "sky-horizon-blend": 0.7,
          "horizon-fog-blend": 0.5,
          "fog-ground-blend": ["interpolate", ["linear"], ["zoom"], 3, 0.97, 8, 0.8, 12, 0.6],
          "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 6, 1, 10, 0.35],
        },
        sources: {
          night: {
            type: "raster",
            tiles: [`${GIBS}/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png`],
            tileSize: 256,
            maxzoom: 8,
            attribution: ATTR_NASA,
          },
          date: {
            type: "raster",
            tiles: dateTiles(imageryDate),
            tileSize: 256,
            maxzoom: 9,
            attribution: ATTR_NASA,
          },
          imagery: {
            type: "raster",
            // Esri World Imagery: sub-metre photos in towns, so close zoom stays
            // sharp (the old Sentinel-2 mosaic is 10 m/px and smeared past zoom 13)
            tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
            tileSize: 256,
            maxzoom: 19,
            attribution: ATTR_IMAGERY,
          },
          dem: { type: "raster-dem", tiles: [DEM_TILES], encoding: "terrarium", tileSize: 256, maxzoom: 13, attribution: ATTR_DEM },
          // hillshade reads its own copy of the elevation (MapLibre's advice)
          relief: { type: "raster-dem", tiles: [DEM_TILES], encoding: "terrarium", tileSize: 256, maxzoom: 12 },
          labels: {
            type: "raster",
            tiles: ["https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}"],
            tileSize: 256,
            maxzoom: 16,
            attribution: ATTR_LABELS,
          },
        },
        layers: [
          { id: "bg", type: "background", paint: { "background-color": "#05080d" } },
          // Night lights only exist at ~500 m/px (NASA Black Marble, zoom 8), so
          // up close they smear. Under them, fade in the sharp day photos dimmed
          // to a moonlit grey, and let the lights thin out a little so streets
          // and fields show through around the glow.
          {
            id: "night-ground",
            type: "raster",
            source: "imagery",
            minzoom: 7,
            layout: { visibility: basemap === "night" ? "visible" : "none" },
            paint: {
              "raster-brightness-max": 0.3,
              "raster-saturation": -0.6,
              "raster-hue-rotate": 200,
              "raster-opacity": ["interpolate", ["linear"], ["zoom"], 7, 0, 9, 1],
            },
          },
          {
            id: "night",
            type: "raster",
            source: "night",
            layout: { visibility: basemap === "night" ? "visible" : "none" },
            paint: {
              "raster-brightness-min": 0.02,
              "raster-contrast": 0.3,
              "raster-saturation": 0.15,
              "raster-opacity": ["interpolate", ["linear"], ["zoom"], 7, 1, 12, 0.55],
            },
          },
          { id: "imagery", type: "raster", source: "imagery", layout: { visibility: basemap === "day" ? "visible" : "none" }, paint: { "raster-brightness-max": 0.97, "raster-contrast": 0.12, "raster-saturation": 0.18 } },
          { id: "date", type: "raster", source: "date", layout: { visibility: basemap === "date" ? "visible" : "none" }, paint: { "raster-brightness-max": 0.92, "raster-contrast": 0.1, "raster-saturation": 0.15 } },
          {
            id: "relief",
            type: "hillshade",
            source: "relief",
            minzoom: 5, // relief only shows close up: skip the cost on the whole globe
            layout: { visibility: basemap === "night" ? "none" : "visible" },
            paint: {
              "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 3, 0.15, 7, 0.35, 11, 0.45],
              "hillshade-shadow-color": "#0b1a2b",
              "hillshade-highlight-color": "#ffffff",
              "hillshade-accent-color": "#0b1a2b",
            },
          },
          { id: "labels", type: "raster", source: "labels", paint: { "raster-opacity": basemap === "night" ? 0.55 : 0.9 } },
        ],
      },
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.touchZoomRotate.disableRotation();

    // real 3D relief (open Mapzen / AWS Terrain Tiles) only when close enough
    // to see it: at globe scale mountains are invisible, the elevation
    // downloads are wasted and picking thin lines on 3D terrain is unreliable
    const TERRAIN_FROM = 6;
    const syncTerrain = () => {
      const want = map.getZoom() >= TERRAIN_FROM;
      if (want !== !!map.getTerrain()) map.setTerrain(want ? { source: "dem", exaggeration: 1.4 } : null);
    };
    map.on("zoomend", syncTerrain);
    map.on("moveend", syncTerrain);

    map.on("load", () => {
      syncTerrain();
      const empty = fc([]);
      // 3D coverage fan + the satellite's drop line, drawn in screen space
      // above the map canvas but below the HTML markers
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "sky-fan");
      map.getCanvasContainer().appendChild(svg);
      fanSvg.current = svg;
      for (const id of ["nightshade", "footprint", "swath", "rings", "track-past", "track-future", "arc", "los", "sats", "sel"]) map.addSource(id, { type: "geojson", data: empty });

      // live day / night: three soft bands (sunset, civil, nautical twilight)
      map.addLayer({ id: "night-fill", type: "fill", source: "nightshade", paint: { "fill-color": ["match", ["get", "band"], 0, "#3a1d08", "#010203"], "fill-opacity": ["match", ["get", "band"], 0, 0.24, 1, 0.2, 0.22] } });
      // your low-orbit horizon: shown until a satellite's own rings replace it
      map.addLayer({ id: "footprint-fill", type: "fill", source: "footprint", paint: { "fill-color": "#f2f5f8", "fill-opacity": 0.04 } });
      map.addLayer({ id: "footprint-line", type: "line", source: "footprint", paint: { "line-color": "#f2f5f8", "line-opacity": 0.45, "line-width": 1, "line-dasharray": [4, 4] } });

      map.addLayer({ id: "rings-fill", type: "fill", source: "rings", paint: { "fill-color": "#7cc4ff", "fill-opacity": ["match", ["get", "el"], 60, 0.1, 30, 0.05, 0.025] } });
      map.addLayer({
        id: "rings-line",
        type: "line",
        source: "rings",
        paint: { "line-color": "#7cc4ff", "line-opacity": ["match", ["get", "el"], 60, 0.8, 30, 0.55, 0.35], "line-width": 1, "line-dasharray": [3, 3] },
      });
      map.addLayer({ id: "swath-fill", type: "fill", source: "swath", paint: { "fill-color": "#7cc4ff", "fill-opacity": 0.16 } });
      map.addLayer({ id: "swath-line", type: "line", source: "swath", paint: { "line-color": "#7cc4ff", "line-opacity": 0.7, "line-width": 1 } });
      map.addLayer({ id: "track-past-glow", type: "line", source: "track-past", layout: { "line-cap": "round" }, paint: { "line-color": "#7cc4ff", "line-width": 7, "line-blur": 5, "line-opacity": 0.28 } });
      map.addLayer({ id: "track-past", type: "line", source: "track-past", paint: { "line-color": "#f2f5f8", "line-opacity": 0.45, "line-width": 1.5 } });
      map.addLayer({ id: "track-future", type: "line", source: "track-future", paint: { "line-color": "#f2f5f8", "line-opacity": 0.85, "line-width": 1.5, "line-dasharray": [2, 2] } });
      // wide invisible lines: easy to hover / click anywhere along the track
      map.addLayer({ id: "track-hit-past", type: "line", source: "track-past", paint: { "line-width": 16, "line-opacity": 0 } });
      map.addLayer({ id: "track-hit-future", type: "line", source: "track-future", paint: { "line-width": 16, "line-opacity": 0 } });
      // glowing pass arc: a wide blurred line under a crisp one
      map.addLayer({ id: "arc-glow", type: "line", source: "arc", layout: { "line-cap": "round" }, paint: { "line-color": "#7cc4ff", "line-width": 14, "line-blur": 10, "line-opacity": 0.55 } });
      map.addLayer({ id: "arc", type: "line", source: "arc", layout: { "line-cap": "round" }, paint: { "line-color": "#c4e4ff", "line-width": 2.5, "line-opacity": 0.95 } });
      map.addLayer({ id: "arc-hit", type: "line", source: "arc", paint: { "line-width": 18, "line-opacity": 0 } });
      map.addLayer({ id: "los", type: "line", source: "los", paint: { "line-color": "#7cc4ff", "line-width": 1.5, "line-dasharray": [1, 2] } });

      map.addLayer({
        id: "sats",
        type: "circle",
        source: "sats",
        paint: {
          // zoom must be the top-level input; the hover size sits inside each stop
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            2,
            ["case", ["boolean", ["feature-state", "hover"], false], 6, 1.6],
            5,
            ["case", ["boolean", ["feature-state", "hover"], false], 7, 2.6],
            9,
            ["case", ["boolean", ["feature-state", "hover"], false], 8, 4],
          ],
          "circle-color": ELEV_COLOR,
          "circle-stroke-color": "#05080d",
          "circle-stroke-width": ["case", ["boolean", ["feature-state", "hover"], false], 2, 0],
          // near the horizon = faint; high in your sky = bright
          "circle-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 1, ["interpolate", ["linear"], ["get", "el"], 0, 0.3, 20, 0.6, 45, 0.95]],
        },
      });
      // generous invisible hit area so dots are easy to hover / tap
      map.addLayer({ id: "sats-hit", type: "circle", source: "sats", paint: { "circle-radius": 11, "circle-opacity": 0 } });

      // invisible: kept as the click target under the satellite icon
      map.addLayer({ id: "sel-dot", type: "circle", source: "sel", paint: { "circle-radius": 14, "circle-opacity": 0 } });

      const setHover = (id: number | null) => {
        if (hoveredRef.current != null) map.setFeatureState({ source: "sats", id: hoveredRef.current }, { hover: false });
        hoveredRef.current = id;
        if (id != null) map.setFeatureState({ source: "sats", id }, { hover: true });
      };
      map.on("mousemove", "sats-hit", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const id = Number(f.id);
        map.getCanvas().style.cursor = "pointer";
        if (hoveredRef.current !== id) setHover(id);
        cb.current.onHover(id, { x: e.point.x, y: e.point.y });
      });
      map.on("mouseleave", "sats-hit", () => {
        map.getCanvas().style.cursor = "";
        setHover(null);
        cb.current.onHover(null, null);
      });
      map.on("click", (e) => {
        // select exactly what the hover card shows (dots can overlap)
        if (hoveredRef.current != null) {
          cb.current.onSelect(hoveredRef.current);
          return;
        }
        const hit = map.queryRenderedFeatures(e.point, { layers: ["sats-hit", "sel-dot"] })[0];
        if (hit) {
          const id = hit.layer.id === "sel-dot" ? Number(hit.properties?.norad) : Number(hit.id);
          if (Number.isFinite(id)) cb.current.onSelect(id);
          return;
        }
        const tr = map.queryRenderedFeatures(e.point, { layers: ["arc-hit", "track-hit-past", "track-hit-future"] })[0];
        if (tr && cb.current.onTrackClick) {
          cb.current.onTrackClick(e.lngLat.lat, e.lngLat.wrap().lng, { x: e.point.x, y: e.point.y });
          return;
        }
        cb.current.onMapClick(e.lngLat.lat, e.lngLat.wrap().lng, { x: e.point.x, y: e.point.y });
      });
      for (const id of ["arc-hit", "track-hit-past", "track-hit-future"]) {
        map.on("mousemove", id, (e) => {
          if (hoveredRef.current != null) return; // a satellite dot wins
          map.getCanvas().style.cursor = "crosshair";
          cb.current.onTrackHover?.(e.lngLat.lat, e.lngLat.wrap().lng, { x: e.point.x, y: e.point.y });
        });
        map.on("mouseleave", id, () => {
          map.getCanvas().style.cursor = "";
          cb.current.onTrackHover?.(null, null, null);
        });
      }
      // a drag ends a fly-to framing, but not Follow: the chase glides back
      map.on("dragstart", () => {
        if (!followRef.current) cb.current.onUserMove?.();
      });
      setReady(true);
    });

    mapRef.current = map;
    // exposed for the end-to-end test, which hovers real dots on the canvas
    (window as unknown as { __orbicaSkyMap?: MLMap }).__orbicaSkyMap = map;
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── observer pin ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!observerMarker.current) {
      const el = document.createElement("div");
      el.className = "sky-observer";
      el.innerHTML = '<span class="sky-observer-pulse"></span><span class="sky-observer-dot"></span><span class="sky-observer-label"></span>';
      observerMarker.current = new maplibregl.Marker({ element: el, anchor: "center" });
    }
    const label = observerMarker.current.getElement().querySelector(".sky-observer-label");
    if (label) label.textContent = `${observer.name} · you`;
    observerMarker.current.setLngLat([observer.lng, observer.lat]).addTo(map);
  }, [observer.lat, observer.lng, observer.name]);

  // ── re-frame when the place or the selected pass changes ──
  const firstFrame = useRef(true);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    // cinematic flights: 2.4–3.4 s by how far the camera travels (3 s on arrival)
    const far = (to: [number, number]) => {
      const c = map.getCenter();
      const dLng = Math.abs(((to[0] - c.lng + 540) % 360) - 180);
      return Math.min(1, Math.hypot(dLng, to[1] - c.lat) / 90);
    };
    const flight = (to: [number, number]) => (reducedMotion() ? 0 : firstFrame.current ? 3000 : 2400 + 1000 * far(to));
    firstFrame.current = false;
    if (selection?.focus) {
      // fly in low beside the track, looking along the direction of flight
      const center: [number, number] = [(selection.focus.lng + observer.lng) / 2, (selection.focus.lat + observer.lat) / 2];
      map.flyTo({
        center,
        ...(map.getContainer().clientWidth >= 1024 ? { padding: { top: 120, bottom: covered.bottom ? 240 : 60, left: covered.left ? 420 : 60, right: covered.right ? 440 : 60 } } : {}),
        zoom: 4.6,
        pitch: 58,
        bearing: selection.focus.bearing - 70,
        duration: flight(center),
        easing: easeInOut,
        curve: 1.6,
        essential: true,
      });
    } else {
      const ring = circle(observer.lat, observer.lng, FOOTPRINT_KM * 1.1);
      const b = new maplibregl.LngLatBounds(ring[0], ring[0]);
      for (const p of ring) b.extend(p);
      // keep the place centred in the part of the map not covered by the
      // floating panels (desktop), and always come back flat and north-up
      const wide = map.getContainer().clientWidth >= 1024;
      const padding = wide ? { top: 140, bottom: covered.bottom ? 260 : 60, left: covered.left ? 480 : 60, right: covered.right ? 470 : 60 } : 24;
      const cam = map.cameraForBounds(b, { padding });
      if (cam) map.flyTo({ ...cam, pitch: 0, bearing: 0, duration: flight([observer.lng, observer.lat]), easing: easeInOut, essential: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameKey, ready]);

  // ── data ──
  // dots glide between ticks: interpolate each one from `sats` (t0) to
  // `satsNext` (t1) at ~25 fps, by the current simulation time
  const latest = useRef({ sats, satsNext, span, getTime, ref: observer.lng });
  latest.current = { sats, satsNext, span, getTime, ref: observer.lng };
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let raf = 0;
    let last = 0;
    const draw = (ts: number) => {
      raf = requestAnimationFrame(draw);
      if (ts - last < 40) return;
      last = ts;
      const { sats: a, satsNext: b, span: sp, getTime: now, ref } = latest.current;
      const f = sp.t1 > sp.t0 ? Math.min(1.2, Math.max(0, (now() - sp.t0) / (sp.t1 - sp.t0))) : 0;
      const src = map.getSource("sats") as GeoJSONSource | undefined;
      if (!src) return;
      src.setData(
        fc(
          a.map((s0) => {
            const s1 = b?.get(s0.norad);
            let lat = s0.lat;
            let lng = unwrapNear(s0.lng, ref);
            let el = s0.elevation;
            if (s1 && f > 0) {
              const lng1 = unwrapNear(s1.lng, lng);
              lat += (s1.lat - lat) * f;
              lng += (lng1 - lng) * f;
              el += (s1.elevation - el) * f;
            }
            return { type: "Feature", id: s0.norad, properties: { el, high: s0.altKm > 8000 }, geometry: { type: "Point", coordinates: [lng, lat] } };
          }),
        ),
      );
      if (hoveredRef.current != null) map.setFeatureState({ source: "sats", id: hoveredRef.current }, { hover: true });
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  // live terminator, refreshed each simulated minute
  const minute = Math.floor(span.t0 / 60_000);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const t = minute * 60_000;
    (map.getSource("nightshade") as GeoJSONSource).setData(
      fc([-0.833, -6, -12].map((th, i) => ({ type: "Feature", properties: { band: i }, geometry: { type: "MultiPolygon", coordinates: nightPolygons(t, th) } }))),
    );
  }, [minute, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    for (const id of ["night", "imagery", "date"] as const) map.setLayoutProperty(id, "visibility", (id === "imagery" ? "day" : id) === basemap ? "visible" : "none");
    map.setLayoutProperty("night-ground", "visibility", basemap === "night" ? "visible" : "none");
    map.setPaintProperty("labels", "raster-opacity", basemap === "night" ? 0.55 : 0.9);
  }, [basemap, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource("date") as maplibregl.RasterTileSource | undefined)?.setTiles(dateTiles(imageryDate));
  }, [imageryDate, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const f: maplibregl.FilterSpecification | null = showHigh ? null : ["!", ["get", "high"]];
    map.setFilter("sats", f);
    map.setFilter("sats-hit", f);
  }, [showHigh, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource("footprint") as GeoJSONSource).setData(
      fc(selection ? [] : [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [circle(observer.lat, observer.lng, FOOTPRINT_KM)] } }]),
    );
  }, [selection == null, ready, observer.lat, observer.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const s = selection;
    (map.getSource("track-past") as GeoJSONSource).setData(fc(s && s.past.length > 1 ? [line(s.past)] : []));
    (map.getSource("track-future") as GeoJSONSource).setData(fc(s && s.future.length > 1 ? [line(s.future)] : []));
    (map.getSource("arc") as GeoJSONSource).setData(fc(s?.arc && s.arc.length > 1 ? [line(s.arc)] : []));
    (map.getSource("swath") as GeoJSONSource).setData(fc(s?.swath ? [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [s.swath] } }] : []));
    const selLng = s ? unwrapNear(s.lng, observer.lng) : 0;
    (map.getSource("sel") as GeoJSONSource).setData(
      fc(s ? [{ type: "Feature", properties: { norad: s.norad }, geometry: { type: "Point", coordinates: [selLng, s.lat] } }] : []),
    );
    (map.getSource("los") as GeoJSONSource).setData(fc(s && s.elevation > 0 ? [line([[observer.lng, observer.lat], [selLng, s.lat]])] : []));
    (map.getSource("rings") as GeoJSONSource).setData(
      fc(
        (s?.rings ?? []).map((r) => ({
          type: "Feature",
          properties: { el: r.elevation },
          geometry: { type: "Polygon", coordinates: [circle(observer.lat, observer.lng, r.km)] },
        })),
      ),
    );
  }, [selection, ready, observer.lat, observer.lng]);

  // ── the selected satellite, exactly where it is this frame ──
  const posAtRef = useRef(positionAt);
  posAtRef.current = positionAt;
  const livePos = useRef<{ lat: number; lng: number; altKm: number; heading: number; speedKmS?: number } | null>(null);
  const telemetry = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const hud = document.createElement("div");
    hud.className = "sky-telemetry";
    hud.hidden = true;
    map.getContainer().appendChild(hud);
    telemetry.current = hud;
    let hudAt = 0;
    let dashAt = -1;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const f = posAtRef.current;
      const p = f ? f(latest.current.getTime()) : null;
      livePos.current = p;
      const hud = telemetry.current;
      if (hud) {
        if (p && followRef.current && chase.current.selection) {
          hud.hidden = false;
          const now = performance.now();
          if (now - hudAt > 100) {
            hudAt = now;
            const sel = chase.current.selection;
            const lat = `${Math.abs(p.lat).toFixed(2)}°${p.lat >= 0 ? "N" : "S"}`;
            const lng = `${Math.abs(p.lng).toFixed(2)}°${p.lng >= 0 ? "E" : "W"}`;
            hud.innerHTML =
              `<b>${sel.title.replace(/</g, "&lt;")}</b>` +
              `<span><i>ALT</i>${Math.round(p.altKm).toLocaleString()} km</span>` +
              `<span><i>VEL</i>${(p.speedKmS ?? 0).toFixed(2)} km/s</span>` +
              `<span><i>POS</i>${lat} ${lng}</span>` +
              `<span><i>HDG</i>${Math.round((p.heading + 360) % 360)}°</span>`;
          }
        } else hud.hidden = true;
      }
      // the upcoming track flows forward like a data stream
      if (chase.current.selection && !reducedMotion()) {
        const di = Math.floor(performance.now() / 70) % DASHES.length;
        if (di !== dashAt) {
          dashAt = di;
          if (map.getLayer("track-future")) map.setPaintProperty("track-future", "line-dasharray", DASHES[di]);
        }
      }
      const m = satMarker.current;
      if (p && m) {
        m.setLngLat([unwrapNear(p.lng, obsLngRef.current), p.lat]);
        drawOverlay.current?.();
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      hud.remove();
      telemetry.current = null;
    };
  }, [ready]);
  const drawOverlay = useRef<(() => void) | null>(null);

  // callout beside the selected satellite: name, NORAD, live altitude
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!selection) {
      satMarker.current?.remove();
      satMarker.current = null;
      setModelEl(null);
      return;
    }
    if (!satMarker.current) {
      const el = document.createElement("div");
      el.className = "sky-sat";
      el.innerHTML =
        // a small spacecraft, top-down: foil-wrapped bus, two solar wings with
        // a cell grid lit from one side, a dish and a soft halo of reflected light
        '<svg class="sky-sat-icon" viewBox="-28 -28 56 56" aria-hidden="true">' +
        '<defs>' +
        '<linearGradient id="ssPanel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b6fa8"/><stop offset=".55" stop-color="#16345c"/><stop offset="1" stop-color="#0b1d36"/></linearGradient>' +
        '<linearGradient id="ssFoil" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6dc8c"/><stop offset=".5" stop-color="#c99a3c"/><stop offset="1" stop-color="#8a6420"/></linearGradient>' +
        '<radialGradient id="ssGlow"><stop offset="0" stop-color="#7cc4ff" stop-opacity=".45"/><stop offset="1" stop-color="#7cc4ff" stop-opacity="0"/></radialGradient>' +
        '<pattern id="ssCells" width="3" height="3" patternUnits="userSpaceOnUse"><path d="M3 0H0V3" fill="none" stroke="#9cc6f0" stroke-opacity=".35" stroke-width=".4"/></pattern>' +
        "</defs>" +
        '<circle r="16" fill="url(#ssGlow)"/>' +
        // wings + struts
        '<rect x="-25" y="-5" width="15" height="10" rx=".6" fill="url(#ssPanel)" stroke="#c9d6e4" stroke-width=".5"/><rect x="-25" y="-5" width="15" height="10" fill="url(#ssCells)"/>' +
        '<rect x="10" y="-5" width="15" height="10" rx=".6" fill="url(#ssPanel)" stroke="#c9d6e4" stroke-width=".5"/><rect x="10" y="-5" width="15" height="10" fill="url(#ssCells)"/>' +
        '<path d="M-10 0H-5M5 0H10" stroke="#c9d6e4" stroke-width="1.2"/>' +
        // bus in gold foil, with a radiator panel and a dish
        '<rect x="-5" y="-6.5" width="10" height="13" rx="1" fill="url(#ssFoil)" stroke="#5a4316" stroke-width=".5"/>' +
        '<path d="M-5 -2.5H5M-5 2H5" stroke="#7a5a1c" stroke-width=".4" stroke-opacity=".7"/>' +
        '<rect x="-3.2" y="3.4" width="6.4" height="2.4" fill="#e8edf3" fill-opacity=".85"/>' +
        '<ellipse cx="0" cy="-8.6" rx="3.4" ry="1.7" fill="#eef2f6" stroke="#9aa6b4" stroke-width=".4"/><path d="M0 -8.6V-11" stroke="#eef2f6" stroke-width=".6"/>' +
        // heading notch (direction of travel)
        '<path d="M0 -14.5l1.6 2.4h-3.2z" fill="#7cc4ff"/>' +
        "</svg>" +
        '<div class="sky-sat-model"></div>' +
        '<span class="sky-sat-line"></span><span class="sky-sat-box"><b></b><i></i></span>';
      satMarker.current = new maplibregl.Marker({ element: el, anchor: "center" });
    }
    const el = satMarker.current.getElement();
    el.querySelector("b")!.textContent = selection.title;
    el.querySelector("i")!.textContent = selection.subtitle;
    el.classList.toggle("has-model", selection.norad === 25544);
    setModelEl(el.querySelector(".sky-sat-model") as HTMLElement);
    const lp = livePos.current;
    satMarker.current.setLngLat(lp ? [unwrapNear(lp.lng, observer.lng), lp.lat] : [unwrapNear(selection.lng, observer.lng), selection.lat]).addTo(map);
  }, [selection, ready, observer.lng]);

  // Each frame: lift the satellite above its ground point by its altitude
  // (in the current perspective), point it along its track, and draw the drop
  // line and, for imagers, the fan down to the camera's strip on the ground.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const update = () => {
      const sel = selRef.current;
      const svg = fanSvg.current;
      if (!svg) return;
      if (!sel) {
        svg.innerHTML = "";
        return;
      }
      // this frame's exact position; the fan (computed per React update) is
      // carried along by the same small offset
      const lp = livePos.current;
      const dLat = lp ? lp.lat - sel.lat : 0;
      const dLng = lp ? ((lp.lng - sel.lng + 540) % 360) - 180 : 0;
      const s = lp
        ? { ...sel, lat: lp.lat, lng: lp.lng, altKm: lp.altKm, heading: lp.heading, fan: sel.fan ? { left: [sel.fan.left[0] + dLng, sel.fan.left[1] + dLat] as [number, number], right: [sel.fan.right[0] + dLng, sel.fan.right[1] + dLat] as [number, number] } : null }
        : sel;
      const ref = obsLngRef.current;
      const g = map.project([unwrapNear(s.lng, ref), s.lat]);
      const n = map.project([unwrapNear(s.lng, ref), s.lat > 80 ? s.lat - 1 : s.lat + 1]);
      const pxPerKm = Math.hypot(n.x - g.x, n.y - g.y) / 111.2;
      const lift = Math.min(240, s.altKm * pxPerKm * Math.sin((map.getPitch() * Math.PI) / 180));
      const m = satMarker.current;
      if (m) {
        m.setOffset([0, -lift]);
        m.getElement().style.setProperty("--sat-rot", `${s.heading - map.getBearing()}deg`);
      }
      const sinP = Math.sin((map.getPitch() * Math.PI) / 180);
      const trail = contrail(map, posAtRef.current, latest.current.getTime(), ref, sinP, g.x, g.y - lift);
      if (lift < 4) {
        svg.innerHTML = TRAIL_DEFS + trail;
        return;
      }
      const sx = g.x;
      const sy = g.y - lift;
      let html =
        TRAIL_DEFS +
        trail +
        '<defs><linearGradient id="skyfan" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7cc4ff" stop-opacity="0.42"/><stop offset="1" stop-color="#7cc4ff" stop-opacity="0.05"/></linearGradient></defs>' +
        `<line x1="${sx}" y1="${sy}" x2="${g.x}" y2="${g.y}" stroke="#f2f5f8" stroke-opacity="0.6" stroke-width="1" stroke-dasharray="2 3"/>` +
        `<circle cx="${g.x}" cy="${g.y}" r="2.5" fill="#f2f5f8" fill-opacity="0.8"/>`;
      if (s.fan) {
        const l = map.project([unwrapNear(s.fan.left[0], ref), s.fan.left[1]]);
        const r = map.project([unwrapNear(s.fan.right[0], ref), s.fan.right[1]]);
        html += `<polygon points="${sx},${sy} ${l.x},${l.y} ${r.x},${r.y}" fill="url(#skyfan)" stroke="#7cc4ff" stroke-opacity="0.65" stroke-width="1" stroke-linejoin="round"/>`;
        // the scan line: where the camera's view meets the ground right now
        html += `<line x1="${l.x}" y1="${l.y}" x2="${r.x}" y2="${r.y}" stroke="#7cc4ff" stroke-opacity="0.35" stroke-width="7" stroke-linecap="round"/><line x1="${l.x}" y1="${l.y}" x2="${r.x}" y2="${r.y}" stroke="#f2f5f8" stroke-opacity="0.95" stroke-width="1.6" stroke-linecap="round"/>`;
      }
      svg.innerHTML = html;
    };
    map.on("render", update);
    drawOverlay.current = update;
    update();
    return () => {
      map.off("render", update);
      drawOverlay.current = null;
    };
  }, [ready]);

  // the acquisition: the real photo develops in the direction of flight as the
  // scan line sweeps the place, with a bright fresh-exposure edge
  useEffect(() => {
    const map = mapRef.current;
    const a = acquisition;
    if (!map || !ready || !a) return;
    const S = 640;
    const HALF = 5; // km, the photo's half-width
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = S;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = a.url;
    const [w, so, e, n] = a.box;
    const W = unwrapNear(w, latest.current.ref);
    const E = W + (e - w);
    map.addSource("acq", { type: "canvas", canvas, coordinates: [[W, n], [E, n], [E, so], [W, so]], animate: true });
    map.addLayer({ id: "acq", type: "raster", source: "acq", paint: { "raster-fade-duration": 0 } }, map.getLayer("swath-fill") ? "swath-fill" : undefined);
    const ppk = S / (2 * HALF);
    const ang = Math.atan2(-a.heading[1], a.heading[0]);
    let raf = 0;
    let lastKey = "";
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const t = latest.current.getTime();
      const sKm = ((t - a.tc) / 1000) * a.vKmS;
      const visible = img.complete && img.naturalWidth > 0 && sKm > -HALF * 1.5 && t - a.tc < 30 * 60_000;
      const key = visible ? (Math.abs(sKm) < HALF * 2 ? sKm.toFixed(2) : "full") : "off";
      if (key === lastKey) return;
      lastKey = key;
      ctx.clearRect(0, 0, S, S);
      if (!visible) return;
      const x = sKm * ppk;
      ctx.save();
      ctx.translate(S / 2, S / 2);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.rect(-S * 2, -S * 2, x + S * 2, S * 4);
      ctx.clip();
      ctx.rotate(-ang);
      ctx.drawImage(img, -S / 2, -S / 2, S, S);
      ctx.restore();
      if (Math.abs(sKm) < HALF * 1.5) {
        ctx.save();
        ctx.translate(S / 2, S / 2);
        ctx.rotate(ang);
        const g = ctx.createLinearGradient(x - 70, 0, x, 0);
        g.addColorStop(0, "rgba(124,196,255,0)");
        g.addColorStop(1, "rgba(124,196,255,0.45)");
        ctx.fillStyle = g;
        ctx.fillRect(x - 70, -S * 2, 70, S * 4);
        ctx.fillStyle = "rgba(242,245,248,0.95)";
        ctx.fillRect(x - 1.5, -S * 2, 3, S * 4);
        ctx.restore();
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      if (map.getLayer("acq")) map.removeLayer("acq");
      if (map.getSource("acq")) map.removeSource("acq");
    };
  }, [ready, acquisition?.url, acquisition?.tc]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Follow: a cinematic chase camera ──
  // Starts with a slow fly-in to a low pose behind the satellite, then tracks
  // it every frame (damped, never restarted eases) looking along its direction
  // of travel, with a gentle drift so it feels like a camera, not a lock.
  // Your own moves are respected: zoom, tilt and rotate become the new framing;
  // a drag pans freely and the camera glides back to the satellite after.
  // During a replay of an imaged pass it dives onto the place as the scan line
  // closes on it, then settles top-down over the photo.
  const chase = useRef({ selection, acquisition, observer });
  chase.current = { selection, acquisition, observer };
  const followRef = useRef(follow);
  followRef.current = follow;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !follow) return;
    let raf = 0;
    let last = performance.now();
    const t0 = performance.now();
    const frame = { zoom: Math.max(3.8, Math.min(map.getZoom() + 0.6, 5.4)), pitch: 62, turn: 0 }; // turn: bearing relative to heading
    let userUntil = 0;
    const wrap = (d: number) => ((d + 540) % 360) - 180;

    // the opening shot
    const sel0 = chase.current.selection;
    const lp0 = livePos.current ?? (sel0 ? { lat: sel0.lat, lng: sel0.lng, heading: sel0.heading } : null);
    if (lp0 && !reducedMotion()) {
      map.flyTo({ center: [unwrapNear(lp0.lng, chase.current.observer.lng), lp0.lat], zoom: frame.zoom, pitch: frame.pitch, bearing: lp0.heading, duration: 3400, curve: 1.9, easing: easeInOut, essential: true });
    }

    // any wheel, drag, pinch or rotate pauses the chase; once you let go, your
    // zoom / tilt / rotation become its framing and it glides back on target
    let userActive = false;
    const poke = (e: Event) => {
      if (e.type === "pointermove" && !(e as PointerEvent).buttons) return;
      userUntil = performance.now() + 900;
      userActive = true;
    };
    const el = map.getCanvasContainer();
    const evs = ["wheel", "pointerdown", "pointermove", "touchstart", "touchmove"] as const;
    evs.forEach((t) => el.addEventListener(t, poke, { passive: true }));
    const step = (ts: number) => {
      raf = requestAnimationFrame(step);
      const dt = Math.min(0.1, (ts - last) / 1000);
      last = ts;
      const { selection: sel, acquisition: a, observer: o } = chase.current;
      if (!sel || map.isEasing() || ts < userUntil) return;
      const lp = livePos.current ?? { lat: sel.lat, lng: sel.lng, heading: sel.heading };
      if (userActive) {
        userActive = false;
        frame.zoom = map.getZoom();
        frame.pitch = map.getPitch();
        frame.turn = wrap(map.getBearing() - lp.heading);
      }
      const life = reducedMotion() ? 0 : 1;
      const tt = (ts - t0) / 1000;
      let lng = unwrapNear(lp.lng, o.lng);
      let lat = lp.lat;
      let zoom = frame.zoom + life * 0.06 * Math.sin(tt / 11);
      let pitch = Math.min(84, frame.pitch + life * 1.8 * Math.sin(tt / 13));
      let bearing = lp.heading + frame.turn + life * 3.5 * Math.sin(tt / 9);
      if (a) {
        const w = smooth(-45_000, -6_000, latest.current.getTime() - a.tc);
        const [bw, bs, be, bn] = a.box;
        lng += (unwrapNear((bw + be) / 2, lng) - lng) * w;
        lat += ((bs + bn) / 2 - lat) * w;
        zoom += (10.2 - zoom) * w;
        pitch += (0 - pitch) * w;
        bearing = bearing * (1 - w); // settle north-up over the photo
      }
      const c = map.getCenter();
      const k = reducedMotion() ? 1 : 1 - Math.exp(-dt / 0.45);
      const kb = reducedMotion() ? 1 : 1 - Math.exp(-dt / 1.4); // turn slowly: no whip
      const cl = unwrapNear(c.lng, lng);
      const b0 = map.getBearing();
      map.jumpTo({
        center: [cl + (lng - cl) * k, c.lat + (lat - c.lat) * k],
        zoom: map.getZoom() + (zoom - map.getZoom()) * k,
        pitch: map.getPitch() + (pitch - map.getPitch()) * k,
        bearing: b0 + wrap(bearing - b0) * kb,
      });
    };
    raf = requestAnimationFrame(step);
    map.getContainer().classList.add("is-following");
    return () => {
      cancelAnimationFrame(raf);
      evs.forEach((t) => el.removeEventListener(t, poke));
      map.getContainer().classList.remove("is-following");
    };
  }, [follow, ready]);

  // rise / highest / set labels as HTML markers (raster style has no glyphs)
  const marksKey = selection?.marks.map((m) => `${m.kind}${m.lng.toFixed(3)}${m.label}`).join("|") ?? "";
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    markMarkers.current.forEach((m) => m.remove());
    markMarkers.current = (selection?.marks ?? []).map((m) => {
      const el = document.createElement("div");
      el.className = `sky-mark sky-mark-${m.kind}`;
      el.innerHTML = `<span class="sky-mark-dot"></span><span class="sky-mark-label"></span>`;
      el.querySelector(".sky-mark-label")!.textContent = m.label;
      return new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([unwrapNear(m.lng, observer.lng), m.lat]).addTo(map);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marksKey, ready, observer.lng]);

  // parent-driven hover (e.g. hovering a row in the list)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (hoveredRef.current === hovered) return;
    if (hoveredRef.current != null) map.setFeatureState({ source: "sats", id: hoveredRef.current }, { hover: false });
    hoveredRef.current = hovered;
    if (hovered != null) map.setFeatureState({ source: "sats", id: hovered }, { hover: true });
  }, [hovered, ready]);

  // Inline position: MapLibre's own (unlayered) CSS sets .maplibregl-map to
  // position: relative, which beats Tailwind's layered `absolute` and would
  // collapse the map to its default 300 px height.
  return (
    <>
      <div ref={box} style={{ position: "absolute", inset: 0 }} aria-label={`Map of satellites above ${observer.name}`} role="application" />
      {modelEl && selection?.norad === 25544 && createPortal(<IssIcon />, modelEl)}
    </>
  );
}

/** Shift a longitude by ±360 so it lies within 180° of `ref` (keeps dots near the observer). */
function unwrapNear(lng: number, ref: number): number {
  let x = lng;
  while (x - ref > 180) x -= 360;
  while (x - ref < -180) x += 360;
  return x;
}

// marching-dash frames for the upcoming track (the pattern shifts one step per frame)
const DASHES: number[][] = [
  [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0],
  [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5],
];

const TRAIL_DEFS = '<defs><filter id="skytrailglow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3.5"/></filter></defs>';
const TRAIL_SECONDS = 180;
const TRAIL_STEPS = 28;

/** A fading contrail of where the satellite was over the last few minutes,
 *  each point lifted by its altitude like the satellite icon, ending at it. */
function contrail(
  map: MLMap,
  at: ((t: number) => { lat: number; lng: number; altKm: number } | null) | null,
  now: number,
  ref: number,
  sinP: number,
  headX: number,
  headY: number,
): string {
  if (!at) return "";
  const pts: [number, number][] = [];
  for (let i = TRAIL_STEPS; i >= 1; i--) {
    const p = at(now - (i * TRAIL_SECONDS * 1000) / TRAIL_STEPS);
    if (!p) continue;
    const lng = unwrapNear(p.lng, ref);
    const g = map.project([lng, p.lat]);
    const n = map.project([lng, p.lat > 80 ? p.lat - 1 : p.lat + 1]);
    const lift = Math.min(240, p.altKm * (Math.hypot(n.x - g.x, n.y - g.y) / 111.2) * sinP);
    pts.push([g.x, g.y - (lift < 4 ? 0 : lift)]);
  }
  pts.push([headX, headY]);
  if (pts.length < 3) return "";
  // drop a trail that jumps across the screen (point on the far side of the globe)
  for (let i = 1; i < pts.length; i++) if (Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) > 400) return "";
  const poly = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  let out = `<polyline points="${poly}" fill="none" stroke="#7cc4ff" stroke-opacity="0.5" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" filter="url(#skytrailglow)"/>`;
  const N = pts.length - 1;
  for (let i = 0; i < N; i++) {
    const k = (i + 1) / N;
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    out += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${k > 0.85 ? "#f2f9ff" : "#a8d8ff"}" stroke-opacity="${(k * k * 0.95).toFixed(3)}" stroke-width="${(0.6 + k * 2.4).toFixed(2)}" stroke-linecap="round"/>`;
  }
  return out;
}
