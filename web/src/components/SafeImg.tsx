"use client";

import { useEffect, useState } from "react";

// An <img> that swaps to a fallback when the source fails to load (404, CDN
// hiccup, etc.) — so broken images never render a broken-icon.
//
// These point at a third-party CDN we don't control. Images inside the viewport
// load eagerly even with loading="lazy", and an eager <img> holds the window
// `load` event open: when that CDN stalls, the page looks hung for 30s+ even
// though our own content is already painted. fetchPriority="low" keeps them off
// the critical path, and mounting the src only after first paint means a slow
// third party can never block the page's load event.
export function SafeImg({
  src,
  alt,
  className,
  fallback = null,
  placeholder = null,
  width,
}: {
  src: string;
  alt: string;
  className?: string;
  fallback?: React.ReactNode;
  /** Shown until the image paints. Lazy + low-priority loading means that can
      be seconds after the card itself appears, and an empty box reads as a
      missing image rather than a loading one. */
  placeholder?: React.ReactNode;
  /** Display width in CSS px. When set, the image is fetched resized + WebP
      through the wsrv.nl image CDN (≈8x smaller than the originals, edge
      cached); if that proxy fails we retry the original before giving up. */
  width?: number;
}) {
  const [failed, setFailed] = useState(false);
  const [direct, setDirect] = useState(!width);
  const url = direct ? src : resized(src, width!);
  const [loaded, setLoaded] = useState(false);
  // Attach the src after mount so the request starts post-paint and can't hold
  // the window `load` event open behind a slow third-party CDN.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  if (failed) return <>{fallback}</>;
  return (
    <>
      {!loaded && placeholder}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={ready ? url : undefined}
        alt={alt}
        loading="lazy"
        decoding="async"
        fetchPriority="low"
        onLoad={() => setLoaded(true)}
        onError={() => (direct ? setFailed(true) : setDirect(true))}
        className={className}
      />
    </>
  );
}

// 2x the display width for sharp images on retina screens.
function resized(src: string, width: number): string {
  if (!/^https?:\/\//.test(src)) return src;
  return `https://wsrv.nl/?url=${encodeURIComponent(src)}&w=${width * 2}&output=webp&q=72`;
}
