import type { Conjunction } from "@/lib/api";
import { fmtMiss, geometry, HEAD_ON_KMS, OVERTAKE_KMS } from "@/lib/intel";
import { HoverTips } from "./HoverTips";

// Close passes as a scatter: how close two objects came (x) against how fast
// they met (y), and the speed says how their paths crossed. Sub-kilometre
// passes carry the accent; the rest are context. The dots are HTML rather than
// SVG so they keep their size on a phone while the plot stretches.

const Y_MAX = 16; // km/s; a head-on pass in low orbit tops out near 15.2
const Y_TICKS = [0, 4, 8, 12, 16];

export const PASS_DOT = { close: "bg-accent", other: "bg-[#7d8a99]" } as const;

const BANDS = [
  { name: "Near head-on", mid: (HEAD_ON_KMS + Y_MAX) / 2 },
  { name: "Crossing", mid: (OVERTAKE_KMS + HEAD_ON_KMS) / 2 },
  { name: "Overtaking", mid: OVERTAKE_KMS / 2 },
];

function summary(items: Conjunction[], closest: Conjunction): string {
  const under1 = items.filter((c) => Number(c.miss_km) < 1).length;
  const headOn = items.filter((c) => Number(c.rel_speed_kms) > HEAD_ON_KMS).length;
  return `Scatter chart of ${items.length} close passes by miss distance and passing speed: ${under1} under 1 km, ${headOn} near head-on. Closest: ${closest.sat_a_name} and ${closest.sat_b_name}, ${fmtMiss(Number(closest.miss_km))} apart at ${Number(closest.rel_speed_kms).toFixed(1)} km/s.`;
}

export function ApproachChart({ items }: { items: Conjunction[] }) {
  if (!items.length) return null;
  const xMax = Math.max(1, Math.ceil(Math.max(...items.map((c) => Number(c.miss_km)))));
  const xStep = xMax <= 5 ? 1 : 2;
  const xTicks = Array.from({ length: Math.floor(xMax / xStep) + 1 }, (_, i) => i * xStep);
  const x = (km: number) => (Math.min(km, xMax) / xMax) * 100;
  const y = (kms: number) => (Math.min(kms, Y_MAX) / Y_MAX) * 100;
  const closest = items.reduce((a, b) => (Number(b.miss_km) < Number(a.miss_km) ? b : a));
  const cx = x(Number(closest.miss_km));

  return (
    <figure>
      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-3">
        <span className="inline-flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${PASS_DOT.close}`} />
          Under 1 km apart
        </span>
        <span className="inline-flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${PASS_DOT.other}`} />1 km or more
        </span>
      </div>
      <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-4">Passing speed · km/s</div>

      <div className="flex h-64 sm:h-72">
        <div aria-hidden className="relative w-7 shrink-0 font-mono text-[10px] tabular-nums text-ink-4">
          {Y_TICKS.map((t) => (
            <span key={t} className="absolute right-2 translate-y-1/2 leading-none" style={{ bottom: `${y(t)}%` }}>
              {t}
            </span>
          ))}
        </div>

        <HoverTips label={summary(items, closest)} className="h-full flex-1 border-b border-l border-line-strong">
          {[OVERTAKE_KMS, HEAD_ON_KMS].map((v) => (
            <div key={v} className="absolute inset-x-0 h-px bg-line" style={{ bottom: `${y(v)}%` }} />
          ))}
          {items.map((c, i) => {
            const miss = Number(c.miss_km);
            const rel = Number(c.rel_speed_kms);
            return (
              <span
                key={i}
                data-tip={`${c.sat_a_name} ⇄ ${c.sat_b_name}`}
                data-tip-sub={`${fmtMiss(miss)} apart · ${rel.toFixed(1)} km/s · ${geometry(rel).label.toLowerCase()}`}
                className="group absolute grid h-4 w-4 -translate-x-1/2 translate-y-1/2 place-items-center"
                style={{ left: `${x(miss)}%`, bottom: `${y(rel)}%` }}
              >
                <span
                  className={`h-2 w-2 rounded-full ring-2 ring-surface transition-transform duration-150 group-hover:scale-150 ${miss < 1 ? PASS_DOT.close : PASS_DOT.other}`}
                />
              </span>
            );
          })}
          <span
            className="pointer-events-none absolute whitespace-nowrap bg-surface/80 px-1 font-mono text-[10px] text-ink-2"
            style={{
              left: `${cx}%`,
              bottom: `${y(Number(closest.rel_speed_kms))}%`,
              transform: cx > 60 ? "translate(calc(-100% - 12px), 50%)" : "translate(12px, 50%)",
            }}
          >
            Closest · {fmtMiss(Number(closest.miss_km))}
          </span>
        </HoverTips>

        <div aria-hidden className="relative hidden w-28 shrink-0 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-4 sm:block">
          {BANDS.map((b) => (
            <span key={b.name} className="absolute left-3 translate-y-1/2 whitespace-nowrap leading-none" style={{ bottom: `${y(b.mid)}%` }}>
              {b.name}
            </span>
          ))}
        </div>
      </div>

      <div aria-hidden className="relative ml-7 mt-2 h-4 font-mono text-[10px] tabular-nums text-ink-4 sm:mr-28">
        {xTicks.map((t, i) => (
          <span
            key={t}
            className="absolute"
            style={{
              left: `${x(t)}%`,
              transform: i === 0 ? undefined : i === xTicks.length - 1 ? "translateX(-100%)" : "translateX(-50%)",
            }}
          >
            {t}
          </span>
        ))}
      </div>
      <div className="ml-7 mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-4 sm:mr-28">
        Miss distance · km — closer on the left
      </div>

      <figcaption className="mt-4 text-xs leading-relaxed text-ink-4">
        Each dot is one pass. The faster two objects meet, the more head-on their paths: below {OVERTAKE_KMS} km/s one
        is overtaking the other; above {HEAD_ON_KMS} km/s they&apos;re flying almost straight at each other.
      </figcaption>
    </figure>
  );
}
