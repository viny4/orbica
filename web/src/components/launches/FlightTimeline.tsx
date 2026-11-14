"use client";

// The flight, event by event, as Launch Library 2 records it: countdown,
// ascent, recovery and orbit, each at its T-/T+ time. "Replay flight" steps
// through the events in order (the whole flight in ~20 s), lighting each one
// and its phase as it "happens". Server-rendered as a plain list first, so
// the content is there without JS.

import { useEffect, useMemo, useRef, useState } from "react";

export type FlightEvent = { t: number; abbrev: string; description?: string | null };

type Phase = "countdown" | "ascent" | "recovery" | "orbit";
const PHASE_LABEL: Record<Phase, string> = {
  countdown: "Countdown",
  ascent: "Ascent",
  recovery: "Booster recovery",
  orbit: "Orbit & payload",
};
const PHASE_DOT: Record<Phase, string> = {
  countdown: "bg-ink-4",
  ascent: "bg-accent",
  recovery: "bg-accent-blue",
  orbit: "bg-success",
};

const RECOVERY = /landing|entry burn|boostback|recovery|splashdown|stage 1 (?!sep)/i;
const ORBIT = /seco|deploy|separation of the payload|payload sep|orbit|ses-?2|spacecraft sep/i;

function phaseOf(e: FlightEvent): Phase {
  if (e.t < 0) return "countdown";
  if (RECOVERY.test(e.abbrev)) return "recovery";
  if (ORBIT.test(e.abbrev)) return "orbit";
  return "ascent";
}

/** -2280 → "T−38:00", 146 → "T+02:26", 3724 → "T+1:02:04". */
export function tClock(t: number): string {
  const sign = t < 0 ? "−" : "+";
  const a = Math.abs(t);
  const h = Math.floor(a / 3600);
  const m = Math.floor((a % 3600) / 60);
  const s = a % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h ? `T${sign}${h}:${mm}:${ss}` : `T${sign}${mm}:${ss}`;
}

const REPLAY_MS = 20_000;

export function FlightTimeline({ events }: { events: FlightEvent[] }) {
  const sorted = useMemo(() => [...events].sort((a, b) => a.t - b.t), [events]);
  const groups = useMemo(() => {
    const out: { phase: Phase; items: { e: FlightEvent; i: number }[] }[] = [];
    sorted.forEach((e, i) => {
      const phase = phaseOf(e);
      const last = out[out.length - 1];
      if (last && last.phase === phase) last.items.push({ e, i });
      else out.push({ phase, items: [{ e, i }] });
    });
    return out;
  }, [sorted]);

  // Replay: walk an index through the events, spacing steps by real time
  // (compressed), with a floor so near-simultaneous events stay readable.
  const [step, setStep] = useState<number | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const stop = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  useEffect(() => stop, []);
  const replay = () => {
    stop();
    if (!sorted.length) return;
    const span = Math.max(1, sorted[sorted.length - 1].t - sorted[0].t);
    let at = 0;
    sorted.forEach((e, i) => {
      if (i > 0) at += Math.max(450, ((e.t - sorted[i - 1].t) / span) * REPLAY_MS);
      timers.current.push(setTimeout(() => setStep(i), at));
    });
    timers.current.push(setTimeout(() => setStep(null), at + 2500));
  };

  if (!sorted.length) return null;
  const active = step != null ? sorted[step] : null;

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-h-[2.5rem] flex-1">
          {active ? (
            <div key={step} className="rp-fade-in">
              <span className="font-mono text-2xl tabular-nums text-accent">{tClock(active.t)}</span>
              <span className="ml-3 text-lg font-light text-ink">{active.abbrev}</span>
              {active.description && <p className="mt-1 text-sm text-ink-3">{active.description}</p>}
            </div>
          ) : (
            <p className="text-sm text-ink-3">
              {sorted.length} events from {tClock(sorted[0].t)} to {tClock(sorted[sorted.length - 1].t)}.
            </p>
          )}
        </div>
        <button type="button" onClick={step == null ? replay : () => { stop(); setStep(null); }} className="btn btn-secondary">
          {step == null ? "▶ Replay flight" : "■ Stop"}
        </button>
      </div>

      {/* progress rail */}
      <div className="relative mb-6 h-1 bg-line" aria-hidden>
        <div
          className="absolute inset-y-0 left-0 bg-accent transition-[width] duration-500 ease-out"
          style={{ width: step == null ? "0%" : `${((step + 1) / sorted.length) * 100}%` }}
        />
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        {groups.map((g, gi) => (
          <div key={gi}>
            <p className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.24em] text-ink-3">
              <span className={`h-1.5 w-1.5 rounded-full ${PHASE_DOT[g.phase]}`} />
              {PHASE_LABEL[g.phase]}
            </p>
            <ol className="border-l border-line">
              {g.items.map(({ e, i }) => {
                const lit = step != null && i <= step;
                const now = step === i;
                return (
                  <li
                    key={i}
                    className={`relative py-2 pl-5 transition-colors duration-300 ${now ? "bg-accent/[0.06]" : ""}`}
                  >
                    <span
                      aria-hidden
                      className={`absolute -left-[4px] top-3.5 h-2 w-2 rounded-full transition-all duration-300 ${
                        now ? "scale-150 bg-accent shadow-[0_0_10px_rgb(255_104_91/0.8)]" : lit ? PHASE_DOT[g.phase] : "bg-surface-3"
                      }`}
                    />
                    <div className="flex items-baseline gap-3">
                      <span className={`w-20 shrink-0 font-mono text-xs tabular-nums ${now ? "text-accent" : "text-ink-3"}`}>{tClock(e.t)}</span>
                      <span className={`text-sm ${now || lit ? "text-ink" : "text-ink-2"}`}>{e.abbrev}</span>
                    </div>
                    {e.description && <p className="ml-[5.75rem] mt-0.5 text-xs leading-relaxed text-ink-4">{e.description}</p>}
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
    </div>
  );
}
