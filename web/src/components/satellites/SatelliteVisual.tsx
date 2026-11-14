"use client";

import { useState } from "react";
import { useExpand } from "@/hooks/useExpand";
import dynamic from "next/dynamic";
import { WebGLGuard, WebGLFallback } from "@/components/three/WebGLGuard";

const Placeholder = ({ label }: { label: string }) => (
  <div className="grid aspect-square w-full place-items-center border border-line bg-black">
    <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-ink-4">{label}</span>
  </div>
);

// Each view is its own chunk, loaded only when shown: the procedural spacecraft
// model is large and most visitors stay on the live orbit.
const OrbitViewer3D = dynamic(() => import("./OrbitViewer3D"), {
  ssr: false,
  loading: () => <Placeholder label="Loading live orbit…" />,
});
const SatelliteModel3D = dynamic(() => import("./SatelliteModel3D"), {
  ssr: false,
  loading: () => <Placeholder label="Loading 3D model…" />,
});

type Mode = "orbit" | "model" | "photo";

export default function SatelliteVisual({
  name,
  line1,
  line2,
  imageUrl,
  purpose,
  orbitType,
  showModel = true,
  allowFullscreen = false,
  satDetails = false,
  detailsHref,
}: {
  name: string;
  line1?: string | null;
  line2?: string | null;
  imageUrl?: string | null;
  purpose?: string | null;
  orbitType?: string | null;
  /** false hides the "3D Model" tab (used on the ISS page). */
  showModel?: boolean;
  /** true adds a "Full screen" button (used on the ISS page). */
  allowFullscreen?: boolean;
  /** true: clicking the satellite locks on and opens its details (ISS page). */
  satDetails?: boolean;
  /** Full details page linked from the satellite popup. */
  detailsHref?: string;
}) {
  const hasTle = Boolean(line1 && line2);
  const [imgOk, setImgOk] = useState(Boolean(imageUrl));
  const tabs: Mode[] = [];
  if (hasTle) tabs.push("orbit");
  if (showModel) tabs.push("model");
  if (imgOk) tabs.push("photo");

  const [mode, setMode] = useState<Mode>(hasTle ? "orbit" : showModel ? "model" : "photo");

  // Expand: grows smoothly to fill the page below the header (shared hook).
  const x = useExpand();
  const expanded = x.expanded;
  const open = x.open;

  const label: Record<Mode, string> = { orbit: "Live Orbit", model: "3D Model", photo: "Photo" };
  const fallback = <WebGLFallback className="aspect-square border border-line" label="3D view needs WebGL" />;

  return (
    <div ref={x.slot} style={x.slotStyle}>
    <div className={expanded ? "fixed z-[60] bg-black shadow-[0_0_0_1px_rgb(244_237_224/0.12)]" : "relative"} style={x.frameStyle}>
      {mode === "orbit" && hasTle && (
        <WebGLGuard fallback={fallback}>
          <div className={expanded ? "h-full w-full" : undefined}>
            <OrbitViewer3D name={name} line1={line1!} line2={line2!} fill={expanded} details={satDetails} onRequestExpand={open} detailsHref={detailsHref} />
          </div>
        </WebGLGuard>
      )}
      {mode === "model" && showModel && (
        <WebGLGuard fallback={fallback}>
          <SatelliteModel3D spec={{ purpose, orbitType, name }} />
        </WebGLGuard>
      )}
      {mode === "photo" && imageUrl && (
        <div className={`relative w-full overflow-hidden border border-line bg-black ${expanded ? "h-full" : "aspect-square"}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={sharpImage(imageUrl, expanded ? 2000 : 1200)}
            alt={name}
            decoding="async"
            onError={() => {
              setImgOk(false);
              setMode(hasTle ? "orbit" : "model");
            }}
            className={`h-full w-full ${expanded ? "object-contain" : "object-cover"}`}
          />
        </div>
      )}

      {allowFullscreen && (
        <button
          type="button"
          onClick={x.isOpen ? x.close : x.open}
          aria-label={expanded ? "Exit full screen" : "Full screen"}
          className="absolute right-3 top-3 z-10 border border-white/20 bg-black/50 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-white/80 backdrop-blur hover:border-white/60 hover:text-white"
        >
          {expanded ? "✕ Exit full screen" : "⤢ Full screen"}
        </button>
      )}

      {tabs.length > 1 && (
        <div className="absolute left-3 top-3 flex" role="group" aria-label="View">
          {tabs.map((t, i) => (
            <button
              key={t}
              onClick={() => setMode(t)}
              aria-pressed={mode === t}
              className={`border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] transition-colors ${i > 0 ? "border-l-0" : ""} ${
                mode === t ? "border-white bg-white text-black" : "border-white/20 bg-black/40 text-white/70 backdrop-blur hover:text-white"
              }`}
            >
              {label[t]}
            </button>
          ))}
        </div>
      )}
    </div>
    </div>
  );
}

/**
 * Wikimedia's Special:FilePath URLs carry a `width` that was stored small
 * (400 px) for thumbnails; ask for a size that stays sharp at display size.
 */
function sharpImage(url: string, width: number): string {
  if (!/wikimedia\.org\/wiki\/Special:FilePath/.test(url)) return url;
  return /[?&]width=\d+/.test(url) ? url.replace(/([?&]width=)\d+/, `$1${width}`) : `${url}${url.includes("?") ? "&" : "?"}width=${width}`;
}
