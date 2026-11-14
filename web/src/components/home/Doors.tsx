// Three ways into the site, each with a small moving preview of what's behind
// it (SVG + SMIL: no JS, no images). Server component.

import Link from "next/link";
import { PALETTE, rgba } from "@/lib/palette";

function TrackPreview() {
  // dots on three tilted orbits around a planet
  const orbits = [
    { rx: 70, ry: 22, rot: -18, dur: 7, n: 3, c: PALETTE.steel },
    { rx: 92, ry: 34, rot: 24, dur: 12, n: 2, c: PALETTE.cream },
    { rx: 112, ry: 16, rot: 4, dur: 20, n: 1, c: PALETTE.coral },
  ];
  return (
    <svg viewBox="-130 -70 260 140" className="h-full w-full" aria-hidden>
      <circle r="34" fill={rgba(PALETTE.steel, 0.12)} stroke={rgba(PALETTE.steel, 0.4)} />
      {orbits.map((o, i) => {
        const path = `M ${-o.rx} 0 A ${o.rx} ${o.ry} 0 1 1 ${o.rx} 0 A ${o.rx} ${o.ry} 0 1 1 ${-o.rx} 0`;
        return (
          <g key={i} transform={`rotate(${o.rot})`}>
            <path d={path} fill="none" stroke={rgba(PALETTE.cream, 0.12)} />
            {Array.from({ length: o.n }, (_, k) => (
              <circle key={k} r="2.6" fill={o.c}>
                <animateMotion dur={`${o.dur}s`} repeatCount="indefinite" path={path} begin={`-${(o.dur * k) / o.n}s`} />
              </circle>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function SkyPreview() {
  // a station arcing across a horizon, under a few stars
  const arc = "M -110 40 Q 0 -90 110 40";
  return (
    <svg viewBox="-130 -70 260 140" className="h-full w-full" aria-hidden>
      {[[-80, -40], [-30, -55], [40, -48], [90, -30], [10, -20], [-60, -10]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="1" fill={rgba(PALETTE.cream, 0.5)}>
          <animate attributeName="opacity" values="0.3;1;0.3" dur={`${3 + i}s`} repeatCount="indefinite" />
        </circle>
      ))}
      <path d={arc} fill="none" stroke={rgba(PALETTE.coral, 0.35)} strokeDasharray="3 5" />
      <circle r="3.4" fill={PALETTE.coral}>
        <animateMotion dur="6s" repeatCount="indefinite" path={arc} />
      </circle>
      <path d="M -130 44 L 130 44" stroke={rgba(PALETTE.cream, 0.35)} />
      <path d="M -130 44 L -100 30 L -70 44 M 60 44 L 85 34 L 110 44" fill="none" stroke={rgba(PALETTE.cream, 0.25)} />
    </svg>
  );
}

function HistoryPreview() {
  // launches per decade, rising
  const bars = [8, 30, 26, 24, 22, 18, 20, 34, 62, 100];
  return (
    <svg viewBox="0 0 260 140" className="h-full w-full" aria-hidden>
      {bars.map((h, i) => {
        const x = 18 + i * 23;
        const y = 120 - h;
        return (
          <rect key={i} x={x} width="14" y={120} height="0" fill={i === bars.length - 1 ? PALETTE.coral : rgba(PALETTE.steel, 0.6)}>
            <animate attributeName="height" values={`0;${h};${h};0`} keyTimes="0;0.35;0.9;1" dur="6s" begin={`${i * 0.08}s`} repeatCount="indefinite" />
            <animate attributeName="y" values={`120;${y};${y};120`} keyTimes="0;0.35;0.9;1" dur="6s" begin={`${i * 0.08}s`} repeatCount="indefinite" />
          </rect>
        );
      })}
      <path d="M 10 120 L 250 120" stroke={rgba(PALETTE.cream, 0.3)} />
      <text x="18" y="134" fontSize="9" fill={rgba(PALETTE.cream, 0.5)} fontFamily="monospace">1957</text>
      <text x="222" y="134" fontSize="9" fill={rgba(PALETTE.cream, 0.5)} fontFamily="monospace">now</text>
    </svg>
  );
}

const DOORS = [
  { href: "/track", title: "Track it live", line: "Every satellite, moving in real time. Grab the globe and follow one.", Preview: TrackPreview },
  { href: "/sky", title: "Your sky", line: "What passed over your home today — and when to look up tonight.", Preview: SkyPreview },
  { href: "/timeline", title: "70 years of launches", line: "From Sputnik to last night's flight, every launch in one story.", Preview: HistoryPreview },
];

export function Doors() {
  return (
    <section className="shell py-16 sm:py-20" aria-labelledby="doors-title">
      <p className="eyebrow">Go deeper</p>
      <h2 id="doors-title" className="sr-only">Explore Orbica</h2>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {DOORS.map(({ href, title, line, Preview }) => (
          <Link
            key={href}
            href={href}
            className="group flex flex-col overflow-hidden border border-line bg-surface/50 transition-[border-color,background-color] duration-300 hover:border-accent/50 hover:bg-surface"
          >
            <div className="h-44 border-b border-line bg-void/60 p-4 transition-transform duration-500 group-hover:scale-[1.03]">
              <Preview />
            </div>
            <div className="p-6">
              <h3 className="text-xl font-light text-ink">
                {title} <span aria-hidden className="inline-block transition-transform group-hover:translate-x-1">→</span>
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-3">{line}</p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
