"use client";

// 48-hour strip centred on now: night shading for the place, one mark per pass
// (diamond = photo/radar imager, dot = wide-view, plus = crewed station), and
// the scene-time cursor. Click a mark to open that pass.

import { useMemo } from "react";
import { sunElevation } from "@/lib/sky/sun";
import type { Pass, Place } from "@/lib/sky/passes";

const ROWS = [
  { key: "detail", label: "Photo / radar", match: (p: Pass) => p.sat.kind === "optical" || p.sat.kind === "radar" },
  { key: "wide", label: "Wide view", match: (p: Pass) => p.sat.kind === "weather" },
  { key: "station", label: "Stations", match: (p: Pass) => p.sat.kind === "station" },
] as const;

export function SkyTimeline({
  passes,
  place,
  from,
  to,
  now,
  sceneTime,
  selectedId,
  onSelect,
}: {
  passes: Pass[];
  place: Place;
  from: number;
  to: number;
  now: number;
  sceneTime: number | null;
  selectedId: string | null;
  onSelect: (p: Pass) => void;
}) {
  const x = (t: number) => ((t - from) / (to - from)) * 100;

  // Night bands at the place, sampled every 15 minutes.
  const nights = useMemo(() => {
    const bands: [number, number][] = [];
    let start: number | null = null;
    for (let t = from; t <= to; t += 15 * 60_000) {
      const dark = sunElevation(place.lat, place.lng, new Date(t)) < 0;
      if (dark && start === null) start = t;
      if (!dark && start !== null) {
        bands.push([start, t]);
        start = null;
      }
    }
    if (start !== null) bands.push([start, to]);
    return bands;
  }, [place.lat, place.lng, from, to]);

  const dayTicks = useMemo(() => {
    const ticks: number[] = [];
    const d = new Date(from);
    d.setHours(24, 0, 0, 0);
    for (let t = d.getTime(); t < to; t += 86_400_000) ticks.push(t);
    return ticks;
  }, [from, to]);

  const counts = ROWS.map((r) => passes.filter(r.match).length);

  return (
    <div className="border border-line bg-void/80 backdrop-blur-sm">
      <div className="flex items-center justify-between border-b border-line px-3 py-2 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3">
        <span>
          <span className="text-ink-4">04 /</span> Timeline · past 24 h → next 24 h · {Intl.DateTimeFormat().resolvedOptions().timeZone}
        </span>
        <span className="hidden items-center gap-2 sm:flex">
          <span className="inline-block h-2 w-4 bg-black/60 ring-1 ring-line" /> Night here
        </span>
      </div>
      <div className="flex">
        <div className="w-28 shrink-0 border-r border-line py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
          {ROWS.map((r, i) => (
            <div key={r.key} className="flex h-6 items-center justify-between px-3">
              <span>{r.label}</span>
              <span className="text-ink">{counts[i]}</span>
            </div>
          ))}
        </div>
        <div className="relative flex-1 py-1.5">
          {nights.map(([a, b]) => (
            <div key={a} className="absolute inset-y-0 bg-black/45" style={{ left: `${x(a)}%`, width: `${x(b) - x(a)}%` }} />
          ))}
          {dayTicks.map((t) => (
            <div key={t} className="absolute inset-y-0 w-px bg-line" style={{ left: `${x(t)}%` }} />
          ))}
          <div className="absolute inset-y-0 w-px bg-ink/60" style={{ left: `${x(now)}%` }} />
          {sceneTime != null && <div className="absolute inset-y-0 w-px bg-accent" style={{ left: `${x(sceneTime)}%` }} />}
          {ROWS.map((r) => (
            <div key={r.key} className="relative h-6">
              {passes.filter(r.match).map((p) => {
                const good = p.imaged || p.nakedEye;
                const sel = p.id === selectedId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelect(p)}
                    title={`${p.sat.name} · ${new Date(p.t).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}`}
                    aria-label={`${p.sat.name}, ${new Date(p.t).toLocaleString()}`}
                    className="absolute top-1/2 grid h-5 w-5 -translate-x-1/2 -translate-y-1/2 place-items-center"
                    style={{ left: `${x(p.t)}%` }}
                  >
                    <Mark kind={r.key} good={good} selected={sel} />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="relative ml-28 h-5 border-t border-line font-mono text-[9px] uppercase tracking-[0.16em] text-ink-4">
        {dayTicks.map((t) => (
          <span key={t} className="absolute top-1 pl-1.5" style={{ left: `${x(t)}%` }}>
            {new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}
          </span>
        ))}
        <span className="absolute top-1 -translate-x-1/2 text-ink" style={{ left: `${x(now)}%` }}>
          Now
        </span>
      </div>
    </div>
  );
}

function Mark({ kind, good, selected }: { kind: "detail" | "wide" | "station"; good: boolean; selected: boolean }) {
  const color = good ? "#ff685b" : "#8cb8d8";
  const ring = selected ? "#f4ede0" : "transparent";
  return (
    <svg viewBox="0 0 20 20" className="h-5 w-5">
      <circle cx={10} cy={10} r={8.5} fill="none" stroke={ring} strokeWidth={1.2} />
      {kind === "detail" && <rect x={6.5} y={6.5} width={7} height={7} transform="rotate(45 10 10)" fill={color} />}
      {kind === "wide" && <circle cx={10} cy={10} r={2.8} fill={color} />}
      {kind === "station" && (
        <g stroke={color} strokeWidth={1.6}>
          <line x1={10} x2={10} y1={5.5} y2={14.5} />
          <line y1={10} y2={10} x1={5.5} x2={14.5} />
        </g>
      )}
    </svg>
  );
}
