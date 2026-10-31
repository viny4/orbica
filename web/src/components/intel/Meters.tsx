import { kpLevel, kpZone, windLevel, type Tone } from "@/lib/intel";

// Segmented meters for the space-weather readings. Each cell's track is tinted
// by the zone it belongs to, so the reader sees where a storm starts; the fill
// runs up to the reading in the colour of the current level. The level is
// always printed as text beside the meter, never left to colour alone.

const FILL: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  muted: "bg-ink-4",
};
const TRACK: Record<Tone, string> = {
  success: "bg-success/15",
  warning: "bg-warning/20",
  danger: "bg-danger/15",
  muted: "bg-white/10",
};

function SegmentedMeter({
  min,
  max,
  step,
  value,
  tone,
  zone,
  label,
  valueText,
  zones,
  ticks,
}: {
  min: number;
  max: number;
  step: number;
  value: number;
  tone: Tone;
  zone: (cellStart: number) => Tone;
  label: string;
  valueText: string;
  zones: { from: number; to: number; text: string }[];
  ticks: number[];
}) {
  const cells = Math.round((max - min) / step);
  const pct = (v: number) => ((v - min) / (max - min)) * 100;
  const grid = { gridTemplateColumns: `repeat(${cells}, minmax(0, 1fr))` };
  return (
    <div>
      {/* The last zone's name sits at the right end, so a short middle zone's
          name can run past its own cells without meeting it. */}
      <div className="mb-2 grid font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4" style={grid}>
        {zones.map((z, i) => (
          <span
            key={z.text}
            className={`whitespace-nowrap ${i === zones.length - 1 ? "text-right" : ""}`}
            style={{ gridColumn: `${Math.round((z.from - min) / step) + 1} / ${Math.round((z.to - min) / step) + 1}`, gridRow: 1 }}
          >
            {z.text}
          </span>
        ))}
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.min(max, Math.max(min, value))}
        aria-valuetext={valueText}
        className="grid gap-[2px]"
        style={grid}
      >
        {Array.from({ length: cells }, (_, i) => {
          const start = min + i * step;
          const fill = Math.min(1, Math.max(0, (value - start) / step));
          return (
            <div
              key={i}
              className={`relative h-2.5 overflow-hidden ${TRACK[zone(start)]} ${i === 0 ? "rounded-l-full" : ""} ${i === cells - 1 ? "rounded-r-full" : ""}`}
            >
              {fill > 0 && <div className={`absolute inset-y-0 left-0 ${FILL[tone]}`} style={{ width: `${fill * 100}%` }} />}
            </div>
          );
        })}
      </div>
      <div className="relative mt-2 h-4 font-mono text-[10px] tabular-nums text-ink-4">
        {ticks.map((t, i) => (
          <span
            key={t}
            className="absolute"
            style={{
              left: `${pct(t)}%`,
              transform: i === 0 ? undefined : i === ticks.length - 1 ? "translateX(-100%)" : "translateX(-50%)",
            }}
          >
            {t.toLocaleString("en-US")}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Kp 0–9: calm below 4, active at 4, a storm (G1–G5) from 5. */
export function KpMeter({ kp }: { kp: number }) {
  const level = kpLevel(kp);
  return (
    <SegmentedMeter
      min={0}
      max={9}
      step={1}
      value={kp}
      tone={level.tone}
      zone={kpZone}
      label="Geomagnetic activity, Kp index from 0 to 9"
      valueText={`Kp ${kp.toFixed(1)}: ${level.label}`}
      zones={[
        { from: 0, to: 4, text: "Calm" },
        { from: 4, to: 5, text: "Active" },
        { from: 5, to: 9, text: "Storm G1–G5" },
      ]}
      ticks={[0, 4, 5, 6, 7, 8, 9]}
    />
  );
}

/** Solar wind 200–1,000 km/s: a slow breeze below 500, fast streams from 700. */
export function WindMeter({ kms }: { kms: number }) {
  const level = windLevel(kms);
  return (
    <SegmentedMeter
      min={200}
      max={1000}
      step={100}
      value={kms}
      tone={level.tone}
      zone={(start) => windLevel(start).tone}
      label="Solar wind speed, 200 to 1,000 km/s"
      valueText={`${Math.round(kms)} km/s: ${level.label}`}
      zones={[
        { from: 200, to: 500, text: "Calm" },
        { from: 500, to: 700, text: "Elevated" },
        { from: 700, to: 1000, text: "Fast" },
      ]}
      ticks={[200, 500, 700, 1000]}
    />
  );
}
