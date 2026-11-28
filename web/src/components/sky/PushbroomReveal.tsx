"use client";

// A satellite photo revealed line by line in the direction the satellite was
// flying, the way a pushbroom sensor actually builds it: a hot scan line leads,
// the unread part waits as a dark raster, and a counter reads LINE 0000 → N.
// One linear transform animation on the compositor (a pushbroom reads at a
// constant rate); no canvas. Reduced motion: a plain fade.
// After Watched's PushbroomReveal (github.com/dev-Armaan/satellites, MIT).

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const REVEAL_MS = 1600;
const pad = (n: number) => String(Math.round(n)).padStart(4, "0");
const two = (n: number) => String(n).padStart(2, "0");
/** "T−00:00:49" */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `T−${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** Unit motion vector in screen space (y down) for a compass heading. */
function motion(headingDeg: number) {
  const h = (headingDeg * Math.PI) / 180;
  return { x: Math.sin(h), y: -Math.cos(h) };
}

export function PushbroomReveal({
  src,
  alt,
  headingDeg,
  lines,
  dim = false,
  holdMs = null,
  children,
}: {
  src: string;
  alt: string;
  /** Ground-track heading, degrees clockwise from the image's up (north). */
  headingDeg: number;
  /** Image lines for the counter (e.g. 1000 for 10 km at 10 m). */
  lines: number;
  /** Mostly cloud: never the brightest thing on screen. */
  dim?: boolean;
  /** Replay time left until the capture moment: the frame waits as raster with
   *  a countdown and develops when this turns null. */
  holdMs?: number | null;
  /** Overlay drawn above the photo (reticle, chips). */
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const sweep = useRef<HTMLDivElement>(null);
  const counter = useRef<HTMLElement>(null);
  const [phase, setPhase] = useState<"loading" | "waiting" | "revealing" | "done" | "error">("loading");
  const holding = holdMs != null;

  useEffect(() => setPhase("loading"), [src]);

  /** The sweep's rotation and travel for the box; null before layout. */
  const geometry = () => {
    const b = box.current;
    if (!b || !b.clientWidth) return null;
    const w = b.clientWidth;
    const h = b.clientHeight;
    const d = motion(headingDeg);
    // where the front meets the box first and last, measured from the centre along the motion
    const proj = [0, w * d.x, h * d.y, w * d.x + h * d.y];
    const c = (w / 2) * d.x + (h / 2) * d.y;
    const from = Math.min(...proj) - c - 2;
    const to = Math.max(...proj) - c + 2;
    const theta = (Math.atan2(d.y, d.x) * 180) / Math.PI;
    return { at: (p: number) => `rotate(${theta}deg) translateX(${from + (to - from) * p}px)`, len: to - from + 8, ext: Math.hypot(w, h) + 8 };
  };

  const place = (el: HTMLDivElement, g: NonNullable<ReturnType<typeof geometry>>) => {
    el.style.setProperty("--len", `${g.len}px`);
    el.style.setProperty("--ext", `${g.ext}px`);
    el.style.transform = g.at(0);
  };

  // waiting for the capture moment: the whole frame is unread raster
  useLayoutEffect(() => {
    const g = geometry();
    if (phase === "waiting" && sweep.current && g) place(sweep.current, g);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (phase === "waiting" && !holding) start();
  }, [phase, holding]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => {
    const el = sweep.current;
    const g = geometry();
    const reduced = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!el || !g || reduced || typeof el.animate !== "function") return setPhase("done");
    place(el, g);
    const at = g.at;
    setPhase("revealing");
    const anim = el.animate([{ transform: at(0) }, { transform: at(1) }], { duration: REVEAL_MS, easing: "linear", fill: "forwards" });
    let raf = 0;
    const tick = () => {
      const p = Math.min(1, Number(anim.currentTime ?? 0) / REVEAL_MS);
      if (counter.current) counter.current.textContent = pad(p * lines);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    anim.onfinish = () => {
      cancelAnimationFrame(raf);
      setPhase("done");
    };
  };

  return (
    <div ref={box} className="relative h-full w-full overflow-hidden bg-void">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        onLoad={() => setPhase("waiting")}
        onError={() => setPhase("error")}
        className={`h-full w-full select-none object-cover ${phase === "loading" ? "opacity-0" : "opacity-100"} ${dim ? "brightness-[0.78]" : ""}`}
      />
      {phase === "loading" && (
        <span className="absolute inset-0 grid place-items-center bg-[linear-gradient(var(--color-line,#222)_1px,transparent_1px),linear-gradient(90deg,var(--color-line,#222)_1px,transparent_1px)] bg-[size:25%_25%] font-mono text-[10px] uppercase tracking-[0.18em] text-ink-3">
          <span className="animate-pulse">Acquiring…</span>
        </span>
      )}
      {phase === "error" && <span className="absolute inset-0 grid place-items-center p-6 text-center text-xs text-ink-3">The archive couldn&apos;t render this crop. Try again in a moment.</span>}
      {(phase === "loading" || phase === "waiting" || phase === "revealing") && (
        <div ref={sweep} aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 h-0 w-0 will-change-transform" style={{ visibility: phase === "loading" ? "hidden" : "visible" }}>
          {/* not yet read: ink with hairlines parallel to the front */}
          <span
            className="absolute left-0"
            style={{ top: "calc(var(--ext) / -2)", height: "var(--ext)", width: "var(--len)", background: "repeating-linear-gradient(90deg, #0b0d10 0 3.5px, rgb(236 232 224 / 0.06) 3.5px 4px)" }}
          />
          {/* trailing glow just behind the front */}
          <span className="absolute" style={{ left: -8, width: 8, top: "calc(var(--ext) / -2)", height: "var(--ext)", background: "linear-gradient(to left, rgb(255 106 26 / 0.42), rgb(255 106 26 / 0))" }} />
          {/* the scan line: signal orange with a bone core */}
          <span className="absolute bg-accent" style={{ left: -1, width: 2, top: "calc(var(--ext) / -2)", height: "var(--ext)", boxShadow: "inset 0.5px 0 0 rgb(236 232 224 / 0.6)" }} />
        </div>
      )}
      {(phase === "revealing" || phase === "done") && children}
      {phase === "waiting" && holding && (
        <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap bg-void/85 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.16em] tabular-nums text-ink-2">
          Awaiting pass · <b className="font-normal text-ink">{countdown(holdMs)}</b>
        </span>
      )}
      <span
        aria-hidden
        className={`pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 bg-void/80 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] tabular-nums text-ink-3 backdrop-blur transition-opacity duration-300 ${phase === "revealing" ? "opacity-100" : "opacity-0"}`}
      >
        <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent align-middle" />
        Line <b ref={counter} className="font-normal text-ink">0000</b> → {pad(lines)}
      </span>
    </div>
  );
}
