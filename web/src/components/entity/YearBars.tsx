"use client";

// Launches per year for one entity, as a single-series bar chart from its
// first year to now. Hover a year to read it; the busiest year is labelled.

import { useState } from "react";

export function YearBars({ years, label = "launches" }: { years: Record<string, number> | null; label?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const entries = Object.entries(years ?? {}).map(([y, n]) => [Number(y), n] as const);
  if (!entries.length) return null;
  const thisYear = new Date().getUTCFullYear();
  const first = Math.min(...entries.map(([y]) => y));
  const last = Math.max(thisYear, ...entries.map(([y]) => y));
  const byYear = new Map(entries);
  const count = last - first + 1;
  const max = Math.max(1, ...entries.map(([, n]) => n));
  const peak = entries.reduce((p, e) => (e[1] > p[1] ? e : p), entries[0]);
  const W = 1000;
  const H = 160;
  const slot = W / count;
  const bw = Math.max(2, slot - Math.min(4, slot * 0.25));
  const h = (n: number) => (n / max) * (H - 28);
  const shown = hover ?? peak[0];

  return (
    <div className="relative" onPointerLeave={() => setHover(null)}>
      <div className="mb-2 flex items-baseline justify-between font-mono text-[10px] uppercase tracking-[0.18em] text-ink-4">
        <span>
          {label} per year · {first}–{last}
        </span>
        <span className="text-ink-2">
          {shown}: <span className="text-accent">{byYear.get(shown) ?? 0}</span>
          {hover == null ? " (busiest)" : ""}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`${label} per year from ${first} to ${last}; busiest ${peak[0]} with ${peak[1]}`}>
        <line x1={0} x2={W} y1={H - 18} y2={H - 18} stroke="rgb(242 245 248 / 0.18)" />
        {Array.from({ length: count }, (_, i) => {
          const y = first + i;
          const n = byYear.get(y) ?? 0;
          const bh = n ? Math.max(2, h(n)) : 0;
          const on = y === hover;
          return (
            <g key={y} onPointerEnter={() => setHover(y)}>
              <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" />
              {n > 0 && <rect x={i * slot + (slot - bw) / 2} y={H - 18 - bh} width={bw} height={bh} rx={Math.min(2, bw / 2)} fill={on ? "#7cc4ff" : y === peak[0] ? "rgb(124 196 255 / 0.7)" : "rgb(242 245 248 / 0.28)"} />}
            </g>
          );
        })}
        {[first, Math.round((first + last) / 2), last].map((y) => (
          <text key={y} x={(y - first + 0.5) * slot} y={H - 4} fontSize="11" textAnchor="middle" fill="rgb(242 245 248 / 0.45)" fontFamily="var(--font-mono, monospace)">
            {y}
          </text>
        ))}
      </svg>
    </div>
  );
}
