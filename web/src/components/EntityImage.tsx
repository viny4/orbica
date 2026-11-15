"use client";

// One image component for every entity photo on Orbica: fades and sharpens in
// once loaded (no layout jump: the frame reserves its aspect ratio), shows the
// credit / licence on hover (always on touch), and renders nothing at all if
// the image fails, so a broken-image icon never appears. Pair with
// resolveImage() from lib/images.ts on the server.

import { useEffect, useState } from "react";
import type { ResolvedImage } from "@/lib/images";

export function EntityImage({
  image,
  alt,
  aspect = "aspect-[16/10]",
  className = "",
  fit = "cover",
  priority = false,
  onMissing = null,
  overlay,
}: {
  image: ResolvedImage | null | undefined;
  alt: string;
  /** Tailwind aspect class for the frame, or "" to size by the parent. */
  aspect?: string;
  className?: string;
  fit?: "cover" | "contain";
  priority?: boolean;
  /** Rendered instead when there is no image or it fails. */
  onMissing?: React.ReactNode;
  /** Optional gradient / content laid over the image. */
  overlay?: React.ReactNode;
}) {
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");
  const [ready, setReady] = useState(priority);
  useEffect(() => setReady(true), []);
  useEffect(() => setState("loading"), [image?.src]);

  if (!image?.src || state === "failed") return <>{onMissing}</>;
  const credit = [image.credit, image.license].filter(Boolean).join(" · ");

  return (
    <figure className={`group/img relative overflow-hidden bg-surface ${aspect} ${className}`}>
      {state === "loading" && <div aria-hidden className="absolute inset-0 animate-pulse bg-surface-2" />}
      {ready && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image.full && priority ? image.full : image.src}
          alt={alt}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={priority ? "high" : "low"}
          onLoad={() => setState("ok")}
          onError={() => setState("failed")}
          className={`h-full w-full transition-[opacity,filter,transform] duration-700 ease-out motion-reduce:transition-none ${fit === "cover" ? "object-cover" : "object-contain"} ${
            state === "ok" ? "scale-100 opacity-100 blur-0" : "scale-[1.02] opacity-0 blur-sm"
          }`}
        />
      )}
      {overlay}
      {credit && state === "ok" && (
        <figcaption className="absolute bottom-0 right-0 max-w-[80%] truncate bg-void/75 px-2 py-0.5 font-mono text-[9px] text-ink-3 opacity-100 backdrop-blur transition-opacity sm:opacity-0 sm:group-hover/img:opacity-100">
          {image.sourceUrl ? (
            <a href={image.sourceUrl} target="_blank" rel="noopener noreferrer" className="hover:text-ink">
              {credit}
            </a>
          ) : (
            credit
          )}
        </figcaption>
      )}
    </figure>
  );
}
