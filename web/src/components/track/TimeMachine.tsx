"use client";

import { useEffect, useRef, useState } from "react";

// Time controls for the live tracker. By default it is LIVE: real time, the
// clock ticking every second. "Time-lapse" fast-forwards the whole catalogue
// (60×–3000×); the slider jumps up to 6 h either way. Any offset shows how far
// from now you are and a one-tap way back to live.
const SPEEDS = [60, 300, 1000, 3000];

function fmtOffset(min: number): string {
  const sign = min < 0 ? "−" : "+";
  const m = Math.round(Math.abs(min));
  const h = Math.floor(m / 60);
  return `${sign}${h ? `${h}h ` : ""}${m % 60}m`;
}

export default function TimeMachine({
  offsetMin,
  setOffsetMin,
  shownTime,
  orbitPeriodMin,
}: {
  offsetMin: number;
  setOffsetMin: (v: number) => void;
  shownTime: Date;
  orbitPeriodMin?: number | null;
}) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(300); // × real time
  const rafRef = useRef<number | null>(null);
  const offsetRef = useRef(offsetMin);
  offsetRef.current = offsetMin;

  // Animate the offset while playing. Reading the latest offset from a ref keeps
  // this effect stable, otherwise each setState would restart the loop.
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const tick = (t: number) => {
      const dt = (t - last) / 1000;
      last = t;
      const next = Math.max(-360, Math.min(360, offsetRef.current + (dt * speed) / 60));
      setOffsetMin(next);
      if (next >= 360) setPlaying(false);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, speed, setOffsetMin]);

  const isLive = Math.abs(offsetMin) < 0.05 && !playing;
  const clock = shownTime.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });
  const date = shownTime.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const goLive = () => {
    setPlaying(false);
    setOffsetMin(0);
  };

  return (
    <div className="pointer-events-auto absolute bottom-20 left-1/2 z-30 flex max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 border border-line-strong bg-void/75 px-3 py-2 backdrop-blur-md sm:bottom-24 sm:flex-nowrap sm:gap-3">
      {/* status + clock */}
      {isLive ? (
        <span className="flex items-center gap-2 border border-emerald-400/50 bg-emerald-400/10 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-success" title="Positions are computed for right now">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70 motion-reduce:animate-none" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          Live
        </span>
      ) : (
        <button
          type="button"
          onClick={goLive}
          className="flex items-center gap-2 border border-line-strong px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-2 transition-colors hover:border-emerald-400/60 hover:text-success"
          title="Back to real time"
        >
          ⟲ Back to live
        </button>
      )}
      <span className="font-mono text-[11px] tabular-nums text-ink">
        <span className="text-ink-3">{date}</span> {clock} <span className="text-ink-4">UTC</span>
      </span>
      {!isLive && <span className="font-mono text-[10px] tabular-nums text-warning">{fmtOffset(offsetMin)}</span>}

      <span className="hidden h-5 w-px bg-line-strong sm:block" />

      {/* time-lapse */}
      <button
        type="button"
        onClick={() => setPlaying((p) => !p)}
        aria-pressed={playing}
        className={`flex items-center gap-1.5 border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.16em] transition-colors ${
          playing ? "border-accent bg-accent/15 text-accent" : "border-line-strong text-ink-2 hover:border-accent hover:text-accent"
        }`}
        title={playing ? "Pause the time-lapse" : "Fast-forward every satellite"}
      >
        {playing ? "❚❚ Pause" : "⏩ Time-lapse"}
      </button>
      <div className="flex gap-px bg-white/10" role="group" aria-label="Time-lapse speed">
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setSpeed(s);
              setPlaying(true);
            }}
            aria-pressed={speed === s}
            className={`px-1.5 py-1 font-mono text-[10px] tabular-nums ${speed === s ? "bg-white text-black" : "bg-void text-ink-3 hover:text-white"}`}
          >
            {s}×
          </button>
        ))}
      </div>

      {/* scrubber: 6 h either side of now */}
      <label className="hidden items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-4 md:flex">
        −6h
        <input
          type="range"
          min={-360}
          max={360}
          step={1}
          value={Math.round(offsetMin)}
          onChange={(e) => {
            setPlaying(false);
            setOffsetMin(Number(e.target.value));
          }}
          className="w-36 cursor-pointer accent-accent lg:w-48"
          aria-label="Jump in time, up to 6 hours either way"
        />
        +6h
      </label>

      {/* orbit jumps */}
      {orbitPeriodMin && (
        <div className="hidden items-center gap-1 lg:flex">
          <button
            type="button"
            onClick={() => setOffsetMin(Math.max(-360, offsetMin - orbitPeriodMin))}
            className="border border-line-strong px-1.5 py-1 font-mono text-[10px] text-ink-2 transition-colors hover:border-accent hover:text-accent"
            title="Back one orbit"
          >
            ⏮ orbit
          </button>
          <button
            type="button"
            onClick={() => setOffsetMin(Math.min(360, offsetMin + orbitPeriodMin))}
            className="border border-line-strong px-1.5 py-1 font-mono text-[10px] text-ink-2 transition-colors hover:border-accent hover:text-accent"
            title="Forward one orbit"
          >
            orbit ⏭
          </button>
        </div>
      )}
    </div>
  );
}
