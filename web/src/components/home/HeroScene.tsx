"use client";

import { useEffect, useState, type ComponentType } from "react";
import { WebGLGuard } from "@/components/three/WebGLGuard";
import { useInView } from "@/components/three/useInView";

type Hero3DProps = { inView: boolean; reducedMotion: boolean; onReady: () => void };

// Hero3D is loaded with a plain import() once `mount` flips, not next/dynamic.
// On Cloudflare (next-on-pages) a `dynamic(..., { ssr: false })` here compiles
// to a reference to a lazy chunk the edge bundle never defines
// ("async__chunk_N is not defined"), so every server render of the homepage
// threw and answered HTTP 500 from 2026-10-14 until this fix. Browsers hid it
// by rebuilding the page client-side; crawlers and the uptime check did not.

// The hero backdrop, in two layers that occupy the same pixels:
//  1. A CSS planet "poster" (gradients + rings, positioned by the --p-* vars
//     set in .hero-planet) — paints instantly, costs no JS, and stays as the
//     fallback when WebGL is missing or the visitor has Save-Data on.
//  2. The WebGL Earth, mounted only once the page has loaded and gone idle, so
//     its ~220 kB of three.js never competes with first paint or hydration.
//     It fades in over the poster when its first textured frame is drawn.
export default function HeroScene() {
  const { ref, inView } = useInView<HTMLDivElement>("0px");
  const [mount, setMount] = useState(false);
  const [ready, setReady] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [Hero3D, setHero3D] = useState<ComponentType<Hero3DProps> | null>(null);

  useEffect(() => {
    if (!mount || Hero3D) return;
    let alive = true;
    import("./Hero3D").then((m) => alive && setHero3D(() => m.default));
    return () => {
      alive = false;
    };
  }, [mount, Hero3D]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.("change", onChange);

    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return () => mq.removeEventListener?.("change", onChange);

    let idle: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = () => setMount(true);
    const schedule = () => {
      if ("requestIdleCallback" in window) idle = window.requestIdleCallback(go, { timeout: 2000 });
      else timer = setTimeout(go, 400);
    };
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });

    return () => {
      mq.removeEventListener?.("change", onChange);
      window.removeEventListener("load", schedule);
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
      if (timer) clearTimeout(timer);
    };
  }, []);

  return (
    <div ref={ref} className="hero-stage pointer-events-none absolute inset-0" aria-hidden>
      {/* Layer 1: CSS poster planet + rings */}
      <div className={`absolute inset-0 transition-opacity duration-1000 ${ready ? "opacity-0" : "opacity-100"}`}>
        <div className="hero-planet">
          <div className="hero-planet-body" />
          <div className="hero-ring hero-ring-1" />
          <div className="hero-ring hero-ring-2" />
        </div>
      </div>

      {/* Layer 2: WebGL Earth */}
      {mount && Hero3D && (
        <div className={`absolute inset-0 transition-opacity duration-1000 ${ready ? "opacity-100" : "opacity-0"}`}>
          <WebGLGuard fallback={null}>
            <Hero3D inView={inView} reducedMotion={reduced} onReady={() => setReady(true)} />
          </WebGLGuard>
        </div>
      )}
    </div>
  );
}
