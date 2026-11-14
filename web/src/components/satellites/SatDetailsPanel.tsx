"use client";

// Details popup for a locked-on satellite: scans open, corner brackets draw
// in, rows rise in sequence with numbers counting up, then a one-line story
// types in word by word. Every value is computed live from the TLE.

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { getOrbitalElements, isInEclipse, type GeoPos } from "@/components/three/geo";
import { sunElevation } from "@/lib/sky/sun";

/**
 * Counts up from 0 to `target` once (when it first becomes available), then
 * follows `target` directly. The live position updates several times a
 * second, so the animation reads the latest target from a ref instead of
 * restarting on every update (which would keep it near 0 forever).
 */
function useCountUp(target: number | null, ms = 900): number | null {
  const latest = useRef(target);
  latest.current = target;
  const [v, setV] = useState<number | null>(null);
  const started = useRef(false);
  const finished = useRef(false);
  const ready = target != null;

  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    const start = performance.now();
    let raf = 0;
    const tick = () => {
      const f = Math.min(1, (performance.now() - start) / ms);
      const eased = 1 - Math.pow(1 - f, 3);
      setV((latest.current ?? 0) * eased);
      if (f < 1) raf = requestAnimationFrame(tick);
      else finished.current = true;
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      // Allow a restart if React re-runs the effect (dev StrictMode) mid-animation.
      if (!finished.current) started.current = false;
    };
  }, [ready, ms]);

  return finished.current ? target : v;
}

/** Minutes until the satellite crosses the shadow line (sunrise or sunset on board). */
function nextTerminator(line1: string, line2: string, from: number): { minutes: number; sunset: boolean } | null {
  const now = isInEclipse(line1, line2, new Date(from));
  for (let s = 30; s <= 120 * 60; s += 30) {
    if (isInEclipse(line1, line2, new Date(from + s * 1000)) !== now) return { minutes: s / 60, sunset: !now };
  }
  return null;
}

function Row({ i, label, children }: { i: number; label: string; children: React.ReactNode }) {
  return (
    <div className="hud-row flex items-baseline justify-between gap-4 border-t border-line py-2" style={{ ["--i" as string]: i }}>
      <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-3">{label}</span>
      <span className="font-mono text-sm tabular-nums text-ink">{children}</span>
    </div>
  );
}

export function SatDetailsPanel({
  name,
  line1,
  line2,
  pos,
  onClose,
  detailsHref,
}: {
  name: string;
  line1: string;
  line2: string;
  pos: GeoPos | null;
  onClose: () => void;
  /** Link to the satellite's full encyclopedia page. */
  detailsHref?: string;
}) {
  const el = useMemo(() => getOrbitalElements(line1, line2), [line1, line2]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Esc closes the popup first (before the expanded view handles Esc).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [onClose]);

  const sunlit = !isInEclipse(line1, line2, new Date(now));
  const groundDay = pos ? sunElevation(pos.lat, pos.lng, new Date(now)) > 0 : null;
  const term = useMemo(() => nextTerminator(line1, line2, now), [line1, line2, Math.floor(now / 30_000)]); // eslint-disable-line react-hooks/exhaustive-deps

  const alt = useCountUp(pos ? pos.altKm : null);
  const kmh = useCountUp(pos ? pos.speedKmS * 3600 : null);
  const period = useCountUp(el ? el.period : null);
  const perDay = useCountUp(el ? el.meanMotion : null);
  const incl = useCountUp(el ? el.inclination : null);

  const story = el && pos
    ? `${name.replace(/ \(.*\)$/, "")} circles Earth every ${el.period.toFixed(1)} minutes, ${el.meanMotion.toFixed(1)} times a day, at ${(pos.speedKmS * 3600).toLocaleString(undefined, { maximumFractionDigits: 0 })} km/h. ` +
      `Right now it's ${sunlit ? "in sunlight" : "in Earth's shadow"} above the ${groundDay ? "day" : "night"} side` +
      (term ? `, and the crew's next ${term.sunset ? "sunset" : "sunrise"} is in ${Math.round(term.minutes)} minutes.` : ".")
    : "";
  // Stable keys: words animate in once, then update in place as numbers change.
  const words = story.split(" ");

  const corner = "absolute border-accent [animation:hud-corner_420ms_var(--ease-out-expo)_both] [animation-delay:180ms]";

  return (
    <div
      role="dialog"
      aria-label={`${name} details`}
      className="hud-scan pointer-events-auto absolute right-4 top-16 z-20 w-[min(340px,calc(100%-2rem))] border border-line-strong bg-void/85 p-5 backdrop-blur-md sm:right-6"
    >
      {/* corner brackets draw in */}
      <span className={`${corner} -left-px -top-px border-l border-t`} />
      <span className={`${corner} -right-px -top-px border-r border-t`} />
      <span className={`${corner} -bottom-px -left-px border-b border-l`} />
      <span className={`${corner} -bottom-px -right-px border-b border-r`} />
      {/* a scan line sweeps down once as it opens */}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 h-px bg-accent/70 [animation:hud-scanline_620ms_ease-out_both]" />

      <div className="flex items-start justify-between">
        <p className="hud-row flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.24em] text-accent" style={{ ["--i" as string]: 0 }}>
          <span className="hud-blink inline-block h-1.5 w-1.5 rounded-full bg-accent" /> Target locked
        </p>
        <button type="button" onClick={onClose} aria-label="Close details" className="-mr-1 -mt-1 px-1 font-mono text-xs text-ink-3 hover:text-ink">
          ✕
        </button>
      </div>
      <h3 className="hud-row mt-2 text-2xl font-light uppercase tracking-tight" style={{ ["--i" as string]: 1 }}>
        {name}
      </h3>
      <p className="hud-row font-mono text-[10px] uppercase tracking-[0.18em] text-ink-3" style={{ ["--i" as string]: 1 }}>
        NORAD {line1.substring(2, 7).trim()} · {sunlit ? "☀ sunlit" : "● in shadow"}
      </p>

      <div className="mt-4">
        <Row i={2} label="Latitude">{pos ? `${Math.abs(pos.lat).toFixed(2)}° ${pos.lat >= 0 ? "N" : "S"}` : "—"}</Row>
        <Row i={3} label="Longitude">{pos ? `${Math.abs(pos.lng).toFixed(2)}° ${pos.lng >= 0 ? "E" : "W"}` : "—"}</Row>
        <Row i={4} label="Altitude">{alt != null ? `${alt.toFixed(0)} km` : "—"}</Row>
        <Row i={5} label="Speed">{kmh != null ? `${Math.round(kmh).toLocaleString()} km/h` : "—"}</Row>
        <Row i={6} label="One orbit">{period != null ? `${period.toFixed(1)} min` : "—"}</Row>
        <Row i={7} label="Orbits a day">{perDay != null ? perDay.toFixed(2) : "—"}</Row>
        <Row i={8} label="Inclination">{incl != null ? `${incl.toFixed(1)}°` : "—"}</Row>
        <Row i={9} label={term?.sunset ? "Next sunset on board" : "Next sunrise on board"}>{term ? `${Math.round(term.minutes)} min` : "—"}</Row>
      </div>

      {story && (
        <p className="mt-4 border-t border-line pt-3 text-sm leading-relaxed text-ink-2" aria-live="polite">
          {words.map((w, i) => (
            <span key={i} className="hud-word inline" style={{ ["--i" as string]: i }}>
              {w}{" "}
            </span>
          ))}
        </p>
      )}

      {detailsHref && (
        <Link
          href={detailsHref}
          className="hud-row group mt-4 flex items-center justify-between border border-accent/50 px-4 py-3 font-mono text-[11px] uppercase tracking-[0.2em] text-accent transition-colors hover:bg-accent hover:text-surface"
          style={{ ["--i" as string]: 11 }}
        >
          See full details
          <span aria-hidden className="transition-transform group-hover:translate-x-1">→</span>
        </Link>
      )}
    </div>
  );
}
