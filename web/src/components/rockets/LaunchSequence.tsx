"use client";

// Ascent display in the style of a launch webcast's mission-control graphic:
// the sky darkens and the horizon curves away as the vehicle climbs, the flight
// path draws itself with the rocket riding it (nose along the direction of
// travel), the first stage peels off at separation and flies back to land when
// the vehicle is reusable, and two dials read out speed and altitude. A rail
// along the bottom marks every event; the current one lights up and its
// caption types in. With `realEvents` (a launch's recorded timeline) the event
// times and names come from the flight itself.
//
// Pure SVG + one requestAnimationFrame clock: light, crisp on any screen, and
// no WebGL needed.

import { useEffect, useMemo, useRef, useState } from "react";
import { deriveConfig, type RocketSpec } from "./rocketConfig";
import { deriveProfile, altitudeAt, velocityAt, formatT, type LaunchProfile } from "./launchProfile";
import { useInView } from "@/components/three/useInView";

type RailEvent = { t: number; label: string; detail?: string | null };
export type RealEvent = { t: number; abbrev: string; description?: string | null };

const W = 800;
const H = 450;
const PAD_X = 90;
const GROUND_Y = 372;
const SPEEDS = [5, 10, 20] as const;

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
function mixHex(a: string, b: string, f: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(lerp(v, pb[i], f))).join(" ")})`;
}

/** Merge a launch's recorded timeline into the modelled profile's key times. */
function withRealTimes(p: LaunchProfile, real?: RealEvent[]): { p: LaunchProfile; rail: RailEvent[] } {
  const flight = (real ?? []).filter((e) => e.t >= -10).sort((a, b) => a.t - b.t);
  if (flight.length < 3) return { p, rail: p.events.map((e) => ({ t: e.t, label: e.label, detail: e.detail })) };
  const find = (re: RegExp) => flight.find((e) => re.test(e.abbrev))?.t;
  const stageSepT = find(/stage 2 sep|stage sep|separation/i) ?? find(/meco/i) ?? p.stageSepT;
  const landingT = find(/landing$|stage 1 landing|booster landing/i) ?? null;
  const fairingT = find(/fairing/i) ?? p.fairingT;
  const secoT = find(/seco/i) ?? null;
  const last = flight[flight.length - 1].t;
  const duration = Math.max(secoT ?? 0, landingT ?? 0, last, stageSepT + 120) + 15;
  return {
    p: { ...p, stageSepT, landingT, fairingT, duration },
    rail: flight.map((e) => ({ t: e.t, label: e.abbrev, detail: e.description })),
  };
}

// Where the vehicle is drawn at time t (screen space). Climbs steeply first,
// then turns downrange: altitude drives height, a slow-then-fast curve drives x.
function vehicleXY(t: number, p: LaunchProfile) {
  if (t <= 0) return { x: PAD_X, y: GROUND_Y - 4 };
  const f = clamp01(t / p.duration);
  const alt = altitudeAt(t, p) / p.targetAltKm;
  const x = PAD_X + (W - PAD_X - 70) * Math.pow(f, 1.55);
  const y = GROUND_Y - 4 - (GROUND_Y - 70) * Math.pow(alt, 0.75);
  return { x, y };
}

// The first stage after separation: a short coast up, a boostback toward the
// pad, then down to the landing (or into the sea when expended).
function boosterXY(t: number, p: LaunchProfile) {
  const sep = vehicleXY(p.stageSepT, p);
  const end = p.landingT ?? p.stageSepT + 300;
  const f = clamp01((t - p.stageSepT) / (end - p.stageSepT));
  const landX = p.landingT ? sep.x + 40 : sep.x + 160;
  const x = lerp(sep.x, landX, f) + Math.sin(f * Math.PI) * 50;
  const arc = Math.sin(Math.min(1, f * 1.6) * Math.PI) * 40; // brief rise, then fall
  const y = lerp(sep.y, GROUND_Y - 4, Math.pow(f, 1.8)) - arc;
  return { x, y, f };
}

function Dial({ value, max, label, unit, x }: { value: number; max: number; label: string; unit: string; x: number }) {
  const r = 34;
  const c = 2 * Math.PI * r * 0.75; // a 270° gauge
  const filled = c * clamp01(value / max);
  return (
    <g transform={`translate(${x} ${H - 58})`}>
      <circle r={r} fill="rgb(8 17 27 / 0.75)" />
      <circle r={r} fill="none" stroke="rgb(242 245 248 / 0.12)" strokeWidth={4} strokeDasharray={`${c} 999`} transform="rotate(135)" />
      <circle r={r} fill="none" stroke="#7cc4ff" strokeWidth={4} strokeDasharray={`${filled} 999`} transform="rotate(135)" strokeLinecap="round" />
      <text y={4} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={15} fill="#f2f5f8">
        {value >= 100 ? Math.round(value).toLocaleString() : value.toFixed(value < 10 ? 1 : 0)}
      </text>
      <text y={19} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={7.5} letterSpacing="1.5" fill="rgb(242 245 248 / 0.6)">
        {unit}
      </text>
      <text y={r + 14} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={8} letterSpacing="2" fill="rgb(242 245 248 / 0.7)">
        {label}
      </text>
    </g>
  );
}

export default function LaunchSequence({ spec, realEvents, autoPlay = false }: { spec: RocketSpec; realEvents?: RealEvent[]; autoPlay?: boolean }) {
  const cfg = useMemo(() => deriveConfig(spec), [spec]);
  const base = useMemo(() => deriveProfile(cfg, { reusable: spec.reusable, name: spec.name }), [cfg, spec.reusable, spec.name]);
  const { p, rail } = useMemo(() => withRealTimes(base, realEvents), [base, realEvents]);
  const start = Math.min(-6, rail[0]?.t ?? -6);

  const { ref, inView } = useInView<HTMLDivElement>();
  const [t, setT] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(10);
  const speedRef = useRef(speed);
  speedRef.current = speed;

  // autoPlay: start the first time it scrolls into view (never restarts on its own).
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoPlay || !inView || autoStarted.current) return;
    autoStarted.current = true;
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(true);
  }, [autoPlay, inView]);

  useEffect(() => {
    if (!playing || !inView) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setT((prev) => {
        const next = prev + dt * speedRef.current;
        if (next >= p.duration) {
          setPlaying(false);
          return p.duration;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, inView, p.duration]);

  const done = t >= p.duration;
  const alt = altitudeAt(t, p);
  const kmh = velocityAt(t, p) * 3600;
  const altF = clamp01(alt / 120);

  // Flight path up to now, and the full planned path (faint).
  const pathTo = (until: number) => {
    const pts: string[] = [];
    for (let s = 0; s <= until; s += Math.max(1, p.duration / 220)) {
      const { x, y } = vehicleXY(s, p);
      pts.push(`${pts.length ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    const end = vehicleXY(until, p);
    pts.push(`L${end.x.toFixed(1)},${end.y.toFixed(1)}`);
    return pts.join(" ");
  };
  const plannedPath = useMemo(() => pathTo(p.duration), [p]); // eslint-disable-line react-hooks/exhaustive-deps
  const flownPath = t > 0 ? pathTo(Math.min(t, p.duration)) : "";

  const here = vehicleXY(Math.max(0, t), p);
  const ahead = vehicleXY(Math.max(0, t) + 2, p);
  const heading = t <= 0.5 ? 0 : (Math.atan2(ahead.x - here.x, here.y - ahead.y) * 180) / Math.PI;
  const staged = t > p.stageSepT;
  const burning = t >= -1 && !(t > p.stageSepT - 4 && t < p.stageSepT + 3) && t < p.duration - 10;
  const booster = staged ? boosterXY(t, p) : null;
  const boosterBurn = booster && p.landingT && (booster.f < 0.12 || booster.f > 0.86) && booster.f < 1;

  // Current rail event + caption.
  let cur: RailEvent | null = null;
  for (const e of rail) if (t >= e.t) cur = e;
  const flicker = 0.85 + Math.sin(t * 37) * 0.1 + Math.sin(t * 13) * 0.05;
  const span = p.duration - start;
  const railX = (tt: number) => 30 + ((tt - start) / span) * (W - 60);

  const launch = () => {
    if (done) setT(start);
    setPlaying(true);
  };

  return (
    <div ref={ref} className="relative w-full overflow-hidden border border-line bg-void">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full select-none" role="img" aria-label={`${spec.name} ascent to orbit, ${formatT(t)}`}>
        <defs>
          <linearGradient id="ls-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={mixHex("#2c5a8f", "#010203", altF)} />
            <stop offset="1" stopColor={mixHex("#8fb6dc", "#0b1a33", altF)} />
          </linearGradient>
          <radialGradient id="ls-glow">
            <stop offset="0" stopColor="#fff3d1" />
            <stop offset="0.35" stopColor="#ffb05a" />
            <stop offset="1" stopColor="#7cc4ff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="ls-atmo" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#8a94a3" stopOpacity="0" />
            <stop offset="1" stopColor="#8a94a3" stopOpacity="0.55" />
          </linearGradient>
        </defs>

        {/* sky */}
        <rect width={W} height={H} fill="url(#ls-sky)" />
        {/* stars fade in above ~40 km */}
        <g opacity={clamp01((alt - 35) / 40)}>
          {Array.from({ length: 70 }).map((_, i) => (
            <circle key={i} cx={(i * 137.5) % W} cy={(i * 59.3) % (H * 0.7)} r={i % 7 === 0 ? 1.3 : 0.7} fill="#f2f5f8" opacity={0.4 + ((i * 17) % 10) / 20} />
          ))}
        </g>

        {/* Earth: flat ground at the pad, curving into a limb as we climb */}
        <g>
          <path
            d={`M0 ${H} L0 ${GROUND_Y + altF * 30} Q${W / 2} ${GROUND_Y - 6 + altF * 2 - altF * 60} ${W} ${GROUND_Y + altF * 30} L${W} ${H} Z`}
            fill={mixHex("#2b3a2e", "#0e2340", altF)}
          />
          <path
            d={`M0 ${GROUND_Y + altF * 30} Q${W / 2} ${GROUND_Y - 6 + altF * 2 - altF * 60} ${W} ${GROUND_Y + altF * 30}`}
            fill="none"
            stroke="url(#ls-atmo)"
            strokeWidth={10 + altF * 14}
            opacity={0.35 + altF * 0.5}
          />
        </g>

        {/* pad + tower (slide away as the climb begins) */}
        <g opacity={1 - clamp01(alt / 3)}>
          <rect x={PAD_X - 26} y={GROUND_Y - 2} width={52} height={4} fill="#3d4653" />
          <rect x={PAD_X + 16} y={GROUND_Y - 62} width={6} height={60} fill="#4a525f" />
          {[0, 1, 2, 3, 4].map((i) => (
            <line key={i} x1={PAD_X + 16} x2={PAD_X + 22} y1={GROUND_Y - 58 + i * 12} y2={GROUND_Y - 52 + i * 12} stroke="#5d6573" />
          ))}
        </g>

        {/* planned and flown path */}
        <path d={plannedPath} fill="none" stroke="rgb(242 245 248 / 0.18)" strokeDasharray="3 5" />
        {flownPath && <path d={flownPath} fill="none" stroke="#7cc4ff" strokeWidth={2} strokeLinecap="round" />}

        {/* returning first stage */}
        {booster && booster.f < 1 && (
          <g transform={`translate(${booster.x} ${booster.y}) rotate(${booster.f < 0.12 ? 160 : 180})`}>
            {boosterBurn && <ellipse cx={0} cy={-11} rx={3} ry={7 * flicker} fill="url(#ls-glow)" />}
            <rect x={-2.5} y={-8} width={5} height={16} rx={1.5} fill="#e9e4da" />
          </g>
        )}
        {booster && booster.f >= 1 && p.landingT && (
          <text x={booster.x} y={GROUND_Y - 10} textAnchor="middle" fontFamily="var(--font-mono)" fontSize={9} letterSpacing="1.5" fill="#34d399">
            ▼ LANDED
          </text>
        )}

        {/* the vehicle: nose along the direction of travel */}
        <g transform={`translate(${here.x} ${here.y}) rotate(${heading})`}>
          {burning && (
            <>
              <circle cx={0} cy={staged ? 14 : 22} r={(staged ? 10 : 18) * flicker} fill="url(#ls-glow)" opacity={0.55} />
              <ellipse cx={0} cy={staged ? 12 : 20} rx={staged ? 3 : 4.5} ry={(staged ? 8 : 13) * flicker} fill="url(#ls-glow)" />
            </>
          )}
          {/* upper stage + fairing */}
          <rect x={-3.5} y={-16} width={7} height={staged ? 22 : 12} rx={1.5} fill="#f2f5f8" />
          <path d="M-3.5 -16 Q0 -26 3.5 -16 Z" fill={t > (p.fairingT ?? Infinity) ? "#c8ccd4" : "#f2f5f8"} />
          {/* first stage until separation */}
          {!staged && <rect x={-4} y={-4} width={8} height={24} rx={1.5} fill="#e9e4da" />}
          {!staged && <rect x={-4} y={-4} width={8} height={2} fill="#7cc4ff" opacity={0.8} />}
        </g>

        {/* readouts */}
        <Dial x={70} value={kmh} max={30000} label="SPEED" unit="KM/H" />
        <Dial x={160} value={alt} max={Math.max(220, p.targetAltKm * 1.1)} label="ALTITUDE" unit="KM" />

        {/* T-clock + caption */}
        <text x={W - 24} y={44} textAnchor="end" fontFamily="var(--font-mono)" fontSize={30} fill="#7cc4ff">
          {formatT(t)}
        </text>
        {cur && (
          <g key={cur.label + cur.t}>
            <text x={W - 24} y={68} textAnchor="end" fontFamily="var(--font-mono)" fontSize={11} letterSpacing="2.5" fill="#f2f5f8" className="rp-fade-in">
              {cur.label.toUpperCase()}
            </text>
            {cur.detail && (
              <text x={W - 24} y={86} textAnchor="end" fontSize={11} fill="rgb(242 245 248 / 0.7)" className="rp-fade-in">
                {cur.detail.length > 70 ? `${cur.detail.slice(0, 68)}…` : cur.detail}
              </text>
            )}
          </g>
        )}

        {/* event rail */}
        <g>
          <line x1={30} x2={W - 30} y1={H - 14} y2={H - 14} stroke="rgb(242 245 248 / 0.15)" />
          <line x1={30} x2={railX(Math.min(t, p.duration))} y1={H - 14} y2={H - 14} stroke="#7cc4ff" strokeWidth={2} />
          {rail.map((e, i) => {
            const passed = t >= e.t;
            const isCur = cur === e;
            return (
              <circle
                key={i}
                cx={railX(e.t)}
                cy={H - 14}
                r={isCur ? 5 : 3.2}
                fill={passed ? "#7cc4ff" : "#05080d"}
                stroke={passed ? "#7cc4ff" : "rgb(242 245 248 / 0.45)"}
                style={{ cursor: "pointer" }}
                onClick={() => {
                  setPlaying(false);
                  setT(e.t);
                }}
              >
                <title>{`${formatT(e.t)} ${e.label}`}</title>
              </circle>
            );
          })}
        </g>
      </svg>

      {/* controls (outside the SVG so they're real buttons) */}
      <div className="flex flex-wrap items-center gap-3 border-t border-line bg-void/90 px-3 py-2">
        <button type="button" onClick={playing ? () => setPlaying(false) : launch} className="btn btn-primary !min-h-0 !px-4 !py-2">
          {done ? "↻ Replay" : playing ? "❚❚ Pause" : t > start ? "▶ Resume" : "▶ Launch"}
        </button>
        <input
          type="range"
          min={start}
          max={p.duration}
          step={0.5}
          value={t}
          onChange={(e) => {
            setPlaying(false);
            setT(parseFloat(e.target.value));
          }}
          aria-label="Scrub the ascent"
          className="min-w-[8rem] flex-1 accent-accent"
        />
        <div className="flex" role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSpeed(s)}
              aria-pressed={speed === s}
              className={`border px-2 py-1 font-mono text-[10px] ${speed === s ? "border-accent text-accent" : "border-line-strong text-ink-3 hover:text-ink"}`}
            >
              {s}×
            </button>
          ))}
        </div>
        {realEvents && realEvents.length >= 3 && (
          <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-success">● Real event times</span>
        )}
      </div>
    </div>
  );
}
