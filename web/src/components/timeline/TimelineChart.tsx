"use client";

// Every orbital launch since Sputnik, one bar per year, as the page's hero.
// Hover (or tap) a year to read it; click to open that year. Decades sit on
// alternating bands, and a rail of milestones above the bars marks the
// moments that shaped the curve — hover one to light up its year.

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { YearSummary } from "@/lib/api";

export const MILESTONES: { year: number; label: string }[] = [
  { year: 1957, label: "Sputnik 1, the first satellite" },
  { year: 1961, label: "Yuri Gagarin, the first human in orbit" },
  { year: 1969, label: "Apollo 11 lands on the Moon" },
  { year: 1981, label: "The first Space Shuttle flight" },
  { year: 1990, label: "Hubble Space Telescope launched" },
  { year: 1998, label: "The first ISS module reaches orbit" },
  { year: 2015, label: "First orbital rocket booster lands" },
  { year: 2024, label: "Starship's booster caught by its tower" },
];

const W = 1000;
const H = 300;
const TOP = 46; // milestone rail
const BOTTOM = 26; // decade labels
const PLOT = H - TOP - BOTTOM;

export function TimelineChart({ years }: { years: YearSummary[] }) {
  const router = useRouter();
  const thisYear = new Date().getUTCFullYear();
  const data = useMemo(
    () =>
      years
        .filter((y) => y.launch_year >= 1957 && y.launch_year <= thisYear)
        // the current year's rollup includes scheduled launches; plot what has flown
        .map((y) => (y.launch_year === thisYear ? { ...y, total_launches: y.successes + y.failures } : y))
        .sort((a, b) => a.launch_year - b.launch_year),
    [years, thisYear],
  );
  const [hover, setHover] = useState<number | null>(null);
  if (data.length < 2) return null;

  const first = data[0].launch_year;
  const n = thisYear - first + 1;
  const slot = W / n;
  const barW = Math.max(2, slot - 3); // ≥2px surface gap between bars
  const max = Math.max(1, ...data.map((d) => d.total_launches));
  const peak = data.reduce((p, d) => (d.total_launches > p.total_launches ? d : p), data[0]);
  const x = (year: number) => (year - first) * slot;
  const h = (v: number) => (v / max) * PLOT;
  const byYear = new Map(data.map((d) => [d.launch_year, d]));
  const decades = Array.from({ length: Math.ceil((thisYear + 1 - Math.floor(first / 10) * 10) / 10) }, (_, i) => Math.floor(first / 10) * 10 + i * 10);

  const hovered = hover != null ? byYear.get(hover) : null;
  const milestone = hover != null ? MILESTONES.find((m) => m.year === hover) : null;
  const tipLeft = hover != null ? Math.min(88, Math.max(12, ((x(hover) + slot / 2) / W) * 100)) : 0;

  return (
    <div className="relative select-none" onPointerLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Orbital launches per year from ${first} to ${thisYear}; peak ${peak.total_launches} in ${peak.launch_year}.`}>
        {/* decade bands */}
        {decades.map((d, i) => {
          const x0 = Math.max(0, x(d));
          const x1 = Math.min(W, x(d + 10));
          return (
            <g key={d}>
              {i % 2 === 0 && <rect x={x0} y={TOP - 8} width={x1 - x0} height={PLOT + 8} fill="rgb(244 237 224 / 0.025)" />}
              <text x={x0 + 4} y={H - 8} fontSize="11" fill="rgb(244 237 224 / 0.5)" fontFamily="var(--font-mono, monospace)">
                {d}s
              </text>
            </g>
          );
        })}

        {/* recessive gridlines */}
        {[0.5, 1].map((f) => (
          <g key={f}>
            <line x1={0} x2={W} y1={TOP + PLOT - f * PLOT} y2={TOP + PLOT - f * PLOT} stroke="rgb(244 237 224 / 0.07)" />
            <text x={W - 2} y={TOP + PLOT - f * PLOT - 4} fontSize="10" textAnchor="end" fill="rgb(244 237 224 / 0.4)" fontFamily="var(--font-mono, monospace)">
              {Math.round(f * max)}
            </text>
          </g>
        ))}
        <line x1={0} x2={W} y1={TOP + PLOT} y2={TOP + PLOT} stroke="rgb(244 237 224 / 0.25)" />

        {/* bars: rounded data-end, anchored to the baseline */}
        {data.map((d) => {
          const bh = Math.max(1, h(d.total_launches));
          const on = hover === d.launch_year;
          const current = d.launch_year === thisYear;
          return (
            <path
              key={d.launch_year}
              d={roundedTop(x(d.launch_year) + (slot - barW) / 2, TOP + PLOT - bh, barW, bh, Math.min(2, barW / 2))}
              fill={on ? "#ff685b" : "#8cb8d8"}
              fillOpacity={on ? 1 : current ? 0.45 : hover != null ? 0.45 : 0.8}
              style={{ transition: "fill-opacity 150ms" }}
            />
          );
        })}

        {/* peak label (selective direct label) */}
        <text
          x={x(peak.launch_year) + slot / 2}
          y={TOP + PLOT - h(peak.total_launches) - 6}
          fontSize="11"
          textAnchor="end"
          fill="rgb(244 237 224 / 0.85)"
          fontFamily="var(--font-mono, monospace)"
        >
          {peak.total_launches} in {peak.launch_year}
        </text>

        {/* milestone rail */}
        <line x1={0} x2={W} y1={14} y2={14} stroke="rgb(244 237 224 / 0.1)" />
        {MILESTONES.filter((m) => m.year >= first && m.year <= thisYear).map((m) => {
          const cx = x(m.year) + slot / 2;
          const on = hover === m.year;
          return (
            <g key={m.year}>
              <line x1={cx} x2={cx} y1={14} y2={TOP + PLOT - h(byYear.get(m.year)?.total_launches ?? 0)} stroke="#ff685b" strokeOpacity={on ? 0.7 : 0.18} strokeDasharray="2 3" />
              <circle cx={cx} cy={14} r={on ? 6 : 4.5} fill={on ? "#ff685b" : "#0d1722"} stroke="#ff685b" strokeWidth={1.5} />
            </g>
          );
        })}

        {/* hit targets: full-height columns, wider than the bars */}
        {Array.from({ length: n }, (_, i) => first + i).map((yr) => (
          <rect
            key={yr}
            x={x(yr)}
            y={0}
            width={slot}
            height={H - BOTTOM}
            fill="transparent"
            className="cursor-pointer"
            onPointerEnter={(e) => e.pointerType === "mouse" && setHover(yr)}
            // mouse: click opens the year; touch: first tap shows it, second opens it
            onClick={() => (hover === yr ? router.push(`/timeline/${yr}`) : setHover(yr))}
          />
        ))}
      </svg>

      {hover != null && (
        <div
          className="pointer-events-none absolute top-10 z-10 w-56 -translate-x-1/2 border border-line-strong bg-void/95 px-3 py-2.5 shadow-xl backdrop-blur"
          style={{ left: `${tipLeft}%` }}
          role="status"
        >
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-lg font-light text-ink">{hover}</span>
            <span className="font-mono text-[11px] text-ink-2">{hovered ? `${hovered.total_launches} launches${hover === thisYear ? " so far" : ""}` : "no data"}</span>
          </div>
          {hovered && hovered.failures > 0 && <div className="mt-0.5 font-mono text-[10px] text-ink-3">{hovered.failures} failed</div>}
          {milestone && <div className="mt-1.5 border-t border-line pt-1.5 text-xs leading-snug text-accent">{milestone.label}</div>}
          <div className="mt-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-ink-4">Click to open {hover}</div>
        </div>
      )}

      {/* milestones as chips: hover one to find it on the chart */}
      <ul className="mt-4 flex flex-wrap gap-2">
        {MILESTONES.filter((m) => m.year >= first && m.year <= thisYear).map((m) => (
          <li key={m.year}>
            <button
              type="button"
              onPointerEnter={(e) => e.pointerType === "mouse" && setHover(m.year)}
              onFocus={() => setHover(m.year)}
              onBlur={() => setHover(null)}
              onClick={() => router.push(`/timeline/${m.year}`)}
              className={`border px-2.5 py-1 text-left text-xs transition-colors ${hover === m.year ? "border-accent text-ink" : "border-line text-ink-3 hover:text-ink"}`}
            >
              <span className="mr-1.5 font-mono text-accent">{m.year}</span>
              {m.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A bar with only its top corners rounded (anchored to the baseline). */
function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}
