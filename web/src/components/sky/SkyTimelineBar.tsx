"use client";

// Timeline + simulation controls. A 48-hour strip in the place's own time
// zone: night shading, "now", the simulation cursor (drag anywhere on the
// strip to scrub), and every predicted pass as a bar from rise to set, on four
// rows: the selected satellite, naked-eye visible passes, high passes (≥ 60°)
// and everything else. Click a bar to open that pass.

import { useMemo, useRef, useState } from "react";
import { CATEGORIES, CATEGORY_GLYPH, CATEGORY_HINT, CATEGORY_LABEL, type PassCategory } from "@/lib/sky/category";
import { sunElevation } from "@/lib/sky/sun";
import type { Pass } from "@/lib/sky/types";
import { fmtTime, tzLabel } from "./useSkyData";

const SPEEDS = [1, 10, 60, 300, 1000];

export interface TimelineProps {
  from: number;
  to: number;
  now: number;
  simTime: number;
  live: boolean;
  playing: boolean;
  speed: number;
  tz: string;
  lat: number;
  lng: number;
  passes: Pass[];
  names: (norad: number) => string;
  selectedNorad: number | null;
  selectedPassId: string | null;
  onScrub: (t: number) => void;
  onSelectPass: (p: Pass) => void;
  onPlay: () => void;
  onSpeed: (s: number) => void;
  onNow: () => void;
  onStep: (ms: number) => void;
  onDate: (dayMs: number) => void;
  /** Camera view: what each pass means for being photographed. */
  categoryOf?: (q: Pass) => PassCategory | null;
}

export function SkyTimelineBar(p: TimelineProps) {
  const { from, to } = p;
  const span = to - from;
  const x = (t: number) => ((t - from) / span) * 100;
  const strip = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [view, setView] = useState<"sky" | "cameras">("sky");
  const cat = p.categoryOf;

  const nights = useMemo(() => {
    const bands: { a: number; b: number; deep: boolean }[] = [];
    let cur: { a: number; deep: boolean } | null = null;
    for (let t = from; t <= to; t += 10 * 60_000) {
      const el = sunElevation(p.lat, p.lng, new Date(t));
      const state = el < -6 ? "deep" : el < -0.833 ? "twi" : null;
      if (state && !cur) cur = { a: t, deep: state === "deep" };
      else if (cur && (!state || (state === "deep") !== cur.deep)) {
        bands.push({ a: cur.a, b: t, deep: cur.deep });
        cur = state ? { a: t, deep: state === "deep" } : null;
      }
    }
    if (cur) bands.push({ a: cur.a, b: to, deep: cur.deep });
    return bands;
  }, [from, to, p.lat, p.lng]);

  // Hour ticks every 3 h in the place's time zone, labelled with local hours.
  const ticks = useMemo(() => {
    const out: { t: number; label: string; day: boolean }[] = [];
    const start = Math.ceil(from / 3_600_000) * 3_600_000;
    for (let t = start; t < to; t += 3_600_000) {
      const h = Number(fmtTime(t, p.tz, { hour: "numeric", hourCycle: "h23" }).replace(/\D/g, "")) % 24;
      if (h % 3 !== 0) continue;
      out.push({ t, label: h === 0 ? fmtTime(t, p.tz, { weekday: "short", day: "numeric" }) : `${String(h).padStart(2, "0")}:00`, day: h === 0 });
    }
    return out;
  }, [from, to, p.tz]);

  const skyRows = [
    { key: "sel", label: p.selectedNorad ? p.names(p.selectedNorad) : "Selected", match: (q: Pass) => q.norad === p.selectedNorad },
    { key: "eye", label: "Visible to the eye", match: (q: Pass) => q.norad !== p.selectedNorad && q.visibility === "visible" },
    { key: "high", label: "High passes ≥ 60°", match: (q: Pass) => q.norad !== p.selectedNorad && q.visibility !== "visible" && q.max.elevation >= 60 },
    { key: "rest", label: "Other passes ≥ 10°", match: (q: Pass) => q.norad !== p.selectedNorad && q.visibility !== "visible" && q.max.elevation < 60 && q.max.elevation >= 10 },
  ].filter((r) => r.key !== "sel" || p.selectedNorad != null);
  const cameraRows = cat
    ? CATEGORIES.map((c) => ({ key: c, label: `${CATEGORY_GLYPH[c]} ${CATEGORY_LABEL[c]}`, hint: CATEGORY_HINT[c], match: (q: Pass) => cat(q) === c }))
    : [];
  const rows: { key: string; label: string; hint?: string; match: (q: Pass) => boolean }[] = view === "cameras" && cat ? cameraRows : skyRows;

  const scrubAt = (clientX: number) => {
    const r = strip.current?.getBoundingClientRect();
    if (!r) return;
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    p.onScrub(from + f * span);
  };

  const isoDay = toIsoDay(p.simTime, p.tz);

  return (
    <div className="border-t border-line bg-void/95 backdrop-blur">
      {/* controls */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
        <div className="flex items-center gap-1">
          <Ctl label="Back 10 minutes" onClick={() => p.onStep(-10 * 60_000)}>−10m</Ctl>
          <Ctl label={p.playing ? "Pause" : "Play"} onClick={p.onPlay} primary>
            {p.playing ? "❚❚" : "▶"}
          </Ctl>
          <Ctl label="Forward 10 minutes" onClick={() => p.onStep(10 * 60_000)}>+10m</Ctl>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="Simulation speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => p.onSpeed(s)}
              aria-pressed={p.speed === s}
              className={`px-2 py-1 font-mono text-[10px] tabular-nums transition-colors ${p.speed === s ? "bg-accent/15 text-accent" : "text-ink-3 hover:text-ink"}`}
            >
              {s}×
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={p.onNow}
          className={`border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.18em] ${p.live ? "border-accent/50 text-accent" : "border-line-strong text-ink-2 hover:text-ink"}`}
        >
          <span className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full ${p.live ? "animate-pulse bg-accent" : "bg-ink-4"}`} />
          {p.live ? "Live" : "Back to now"}
        </button>
        <label className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">
          Date
          <input
            type="date"
            value={isoDay}
            onChange={(e) => {
              const [y, m, d] = e.target.value.split("-").map(Number);
              if (y && m && d) p.onDate(Date.UTC(y, m - 1, d, 12));
            }}
            className="border border-line bg-transparent px-1.5 py-0.5 text-ink [color-scheme:dark]"
          />
        </label>
        {cat && (
          <div className="flex border border-line font-mono text-[10px] uppercase tracking-[0.16em]" role="group" aria-label="Timeline view">
            {(["sky", "cameras"] as const).map((v) => (
              <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} className={`px-2 py-1 ${view === v ? "bg-accent/15 text-accent" : "text-ink-3 hover:text-ink"}`}>
                {v === "sky" ? "Sky" : "Cameras"}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto text-right font-mono tabular-nums">
          <span className="text-sm text-ink">{fmtTime(p.simTime, p.tz, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
          <span className="ml-2 text-[10px] uppercase tracking-[0.16em] text-ink-4">{tzLabel(p.tz, p.simTime)} · {p.tz}</span>
        </div>
      </div>

      {/* strip */}
      <div className="flex border-t border-line">
        <div className="hidden w-40 shrink-0 border-r border-line py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3 sm:block">
          {rows.map((r) => (
            <div key={r.key} title={r.hint} className={`flex h-5 items-center justify-between gap-2 px-3 ${r.key === "sel" || r.key === "image" ? "text-accent" : ""}`}>
              <span className="truncate">{r.label}</span>
              <span className="text-ink">{p.passes.filter(r.match).length}</span>
            </div>
          ))}
        </div>
        <div
          ref={strip}
          className="relative flex-1 cursor-ew-resize touch-none select-none py-1"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest("button")) return;
            dragging.current = true;
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            scrubAt(e.clientX);
          }}
          onPointerMove={(e) => dragging.current && scrubAt(e.clientX)}
          onPointerUp={() => (dragging.current = false)}
          role="slider"
          aria-label="Simulation time"
          aria-valuemin={from}
          aria-valuemax={to}
          aria-valuenow={p.simTime}
          aria-valuetext={fmtTime(p.simTime, p.tz, { weekday: "short", hour: "2-digit", minute: "2-digit" })}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") p.onStep(e.shiftKey ? -3_600_000 : -60_000);
            if (e.key === "ArrowRight") p.onStep(e.shiftKey ? 3_600_000 : 60_000);
          }}
        >
          {nights.map((n) => (
            <div key={n.a} className={`absolute inset-y-0 ${n.deep ? "bg-black/55" : "bg-black/25"}`} style={{ left: `${x(n.a)}%`, width: `${x(n.b) - x(n.a)}%` }} />
          ))}
          {ticks.map((t) => (
            <div key={t.t} className={`absolute inset-y-0 w-px ${t.day ? "bg-line-strong" : "bg-line"}`} style={{ left: `${x(t.t)}%` }} />
          ))}
          {p.now >= from && p.now <= to && <div className="absolute inset-y-0 w-px bg-accent/80" style={{ left: `${x(p.now)}%` }} />}
          {rows.map((r) => (
            <div key={r.key} className="relative h-5">
              {p.passes.filter(r.match).map((q) => {
                const a = q.rise?.t ?? from;
                const b = q.set?.t ?? to;
                const sel = q.id === p.selectedPassId;
                if (view === "cameras") {
                  // a glyph at culmination: the moment a camera would take the picture
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => p.onSelectPass(q)}
                      title={`${p.names(q.norad)} · ${fmtTime(q.max.t, p.tz)} · ${r.hint ?? ""}`}
                      aria-label={`${p.names(q.norad)}, ${r.label} at ${fmtTime(q.max.t, p.tz)}`}
                      className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 font-mono text-[11px] leading-none ${r.key === "image" ? "text-accent" : "text-ink-2"} ${sel ? "scale-150 text-ink" : "hover:text-ink"}`}
                      style={{ left: `${x(q.max.t)}%` }}
                    >
                      {CATEGORY_GLYPH[r.key as PassCategory]}
                    </button>
                  );
                }
                const color = r.key === "sel" ? "bg-accent" : q.visibility === "visible" ? "bg-accent" : q.max.elevation >= 60 ? "bg-ink" : "bg-accent-blue/70";
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => p.onSelectPass(q)}
                    title={`${p.names(q.norad)} · ${fmtTime(q.max.t, p.tz)} · ${Math.round(q.max.elevation)}° max`}
                    aria-label={`${p.names(q.norad)}, highest ${Math.round(q.max.elevation)} degrees at ${fmtTime(q.max.t, p.tz)}`}
                    className={`absolute top-1/2 h-2.5 -translate-y-1/2 rounded-[2px] ${color} ${sel ? "ring-2 ring-ink" : "hover:ring-1 hover:ring-ink/70"}`}
                    style={{ left: `${x(a)}%`, width: `max(4px, ${x(b) - x(a)}%)`, opacity: 0.45 + Math.min(1, q.max.elevation / 90) * 0.55 }}
                  />
                );
              })}
            </div>
          ))}
          <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-accent shadow-[0_0_8px_#7cc4ff]" style={{ left: `${x(p.simTime)}%` }} />
        </div>
      </div>
      <div className="relative ml-0 h-5 border-t border-line font-mono text-[9px] uppercase tracking-[0.14em] text-ink-4 sm:ml-40">
        {ticks.map((t) => (
          <span key={t.t} className={`absolute top-1 -translate-x-1/2 whitespace-nowrap ${t.day ? "text-ink-2" : ""}`} style={{ left: `${x(t.t)}%` }}>
            {t.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function Ctl({ label, onClick, primary, children }: { label: string; onClick: () => void; primary?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`grid h-7 min-w-7 place-items-center px-2 font-mono text-[11px] ${primary ? "bg-accent text-void hover:bg-accent/85" : "border border-line text-ink-2 hover:text-ink"}`}
    >
      {children}
    </button>
  );
}

/** The place-local calendar day of t as YYYY-MM-DD (for the date input). */
function toIsoDay(t: number, tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
    return parts; // en-CA formats as YYYY-MM-DD
  } catch {
    return new Date(t).toISOString().slice(0, 10);
  }
}
