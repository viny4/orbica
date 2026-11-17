"use client";

// Imagery around one point on the ground, centred, with a crosshair, a scale
// bar and a north arrow.
//  - TileView: any XYZ imagery (reference mosaics, NASA daily images).
//  - PassImage: NASA's daily true-colour image from a satellite's own camera
//    for a pass date, with an honest caption: whether this pass actually put
//    the place inside the camera's strip, or the mosaic comes from its other
//    overpasses that day. Never presented as more than it is.

import { useEffect, useState, type ReactNode } from "react";

const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";
const LAYERS: Record<number, { layer: string; label: string }> = {
  25994: { layer: "MODIS_Terra_CorrectedReflectance_TrueColor", label: "TERRA · MODIS" },
  27424: { layer: "MODIS_Aqua_CorrectedReflectance_TrueColor", label: "AQUA · MODIS" },
  37849: { layer: "VIIRS_SNPP_CorrectedReflectance_TrueColor", label: "SUOMI NPP · VIIRS" },
  43013: { layer: "VIIRS_NOAA20_CorrectedReflectance_TrueColor", label: "NOAA-20 · VIIRS" },
  54234: { layer: "VIIRS_NOAA21_CorrectedReflectance_TrueColor", label: "NOAA-21 · VIIRS" },
};
export const hasPassImage = (norad: number) => norad in LAYERS;

/** Sentinel-2 cloudless (EOX, 2016, CC BY 4.0): reference imagery of the ground. */
export const EOX_TILE = (z: number, x: number, y: number) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${z}/${y}/${x}.jpg`;

const N = 3;
const NICE = [1, 2, 5, 10, 20, 50, 100, 200, 500];

export function TileView({
  url,
  z,
  lat,
  lng,
  label,
  credit,
  missing = null,
}: {
  url: (z: number, x: number, y: number) => string;
  z: number;
  lat: number;
  lng: number;
  label: string;
  credit: string;
  missing?: ReactNode;
}) {
  const key = url(z, 0, 0);
  const [loaded, setLoaded] = useState(0);
  const [failed, setFailed] = useState(0);
  useEffect(() => {
    setLoaded(0);
    setFailed(0);
  }, [key, lat, lng, z]);
  if (failed > 2) return <>{missing}</>;

  // fractional tile coordinates of the point; the 3×3 grid is drawn at 150%
  // of the frame and shifted so the point sits at the centre
  const n = 2 ** z;
  const latR = (lat * Math.PI) / 180;
  const xf = ((lng + 180) / 360) * n;
  const yf = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
  const x0 = Math.floor(xf) - 1;
  const y0 = Math.floor(yf) - 1;
  const frameKm = (((40_075_016 * Math.cos(latR)) / n) * 2) / 1000; // the frame shows 2 tiles' width
  const bar = NICE.filter((k) => k <= frameKm / 3).pop() ?? 1;
  const ready = loaded >= N * N - 1;

  return (
    <figure className="relative aspect-square overflow-hidden border border-line bg-black">
      <div className="absolute" style={{ width: "150%", height: "150%", left: `${50 - 50 * (xf - x0)}%`, top: `${50 - 50 * (yf - y0)}%` }}>
        <div className="grid h-full w-full grid-cols-3 grid-rows-3">
          {Array.from({ length: N * N }, (_, i) => {
            const tx = (((x0 + (i % N)) % n) + n) % n;
            const ty = y0 + Math.floor(i / N);
            return (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={i}
                alt=""
                src={url(z, tx, ty)}
                onLoad={() => setLoaded((v) => v + 1)}
                onError={() => setFailed((v) => v + 1)}
                className={`h-full w-full object-cover transition-opacity duration-700 ${ready ? "opacity-100" : "opacity-0"}`}
              />
            );
          })}
        </div>
      </div>
      <svg viewBox="0 0 100 100" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
        <circle cx="50" cy="50" r="5" fill="none" stroke="#7cc4ff" strokeWidth="0.6" />
        <circle cx="50" cy="50" r="0.7" fill="#7cc4ff" />
        {[
          [50, 41, 50, 45],
          [50, 55, 50, 59],
          [41, 50, 45, 50],
          [55, 50, 59, 50],
        ].map(([a, b, c, d], i) => (
          <line key={i} x1={a} y1={b} x2={c} y2={d} stroke="#7cc4ff" strokeWidth="0.6" />
        ))}
      </svg>
      <span className="absolute left-2 top-2 bg-void/80 px-1.5 py-0.5 font-mono text-[9px] tracking-[0.14em] text-ink">{label}</span>
      <figcaption className="absolute right-2 top-2 bg-void/80 px-1.5 py-0.5 font-mono text-[9px] text-ink-3">{credit}</figcaption>
      <span className="absolute bottom-2 right-2 bg-void/80 px-1.5 py-0.5 font-mono text-[9px] text-ink">▲ N</span>
      <div className="absolute bottom-2 left-2 font-mono text-[9px] text-ink" style={{ width: `${(bar / frameKm) * 100}%` }}>
        <div className="h-1 border-x border-b border-ink" />
        <span className="mt-0.5 inline-block bg-void/80 px-1">{bar} km</span>
      </div>
      {!ready && <span className="absolute inset-0 grid place-items-center font-mono text-[10px] text-ink-4">Loading imagery…</span>}
    </figure>
  );
}

export function PassImage({
  norad,
  t,
  lat,
  lng,
  daylight,
  place,
  groundKm,
  swathKm,
}: {
  norad: number;
  t: number;
  lat: number;
  lng: number;
  daylight: boolean;
  place: string;
  /** Ground distance from the place to the track at closest approach. */
  groundKm: number | null;
  swathKm: number | null;
}) {
  const cfg = LAYERS[norad];
  if (!cfg) return null;
  const date = new Date(t).toISOString().slice(0, 10);
  if (t > Date.now() - 3 * 3_600_000) return <Note>NASA publishes this camera&apos;s image a few hours after the pass. Check back later.</Note>;
  if (!daylight) return <Note>This pass was in darkness, so the camera had no daylight picture of {place}.</Note>;
  const inFrame = groundKm != null && swathKm != null ? groundKm <= swathKm / 2 : null;
  return (
    <>
      <TileView
        url={(z, x, y) => `${GIBS}/${cfg.layer}/default/${date}/GoogleMapsCompatible_Level9/${z}/${y}/${x}.jpg`}
        z={8}
        lat={lat}
        lng={lng}
        label={cfg.label}
        credit={`NASA GIBS · ${date}`}
        missing={<Note>NASA has no image from this camera for {date} yet.</Note>}
      />
      <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
        {inFrame === true
          ? `On this pass ${place} was ${Math.round(groundKm!)} km from the track, inside the camera's ${swathKm!.toLocaleString()} km strip. The picture is that camera's daily mosaic for ${date}, which should include this overpass.`
          : inFrame === false
            ? `On this pass ${place} was ${Math.round(groundKm!)} km from the track, beyond the camera's ${Math.round(swathKm! / 2).toLocaleString()} km reach, so this pass didn't image it. The picture is the camera's daily mosaic for ${date}, from its other overpasses that day.`
            : `The camera's daily mosaic for ${date}.`}
      </p>
    </>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-3 border border-line px-3 py-2 text-xs text-ink-3">{children}</p>;
}
