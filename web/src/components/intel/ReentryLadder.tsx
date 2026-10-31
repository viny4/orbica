import { Fragment } from "react";
import Link from "next/link";
import type { Reentry } from "@/lib/api";
import { expectedReentry, REENTRY_BANDS, REENTRY_LIMIT } from "@/lib/intel";
import { HoverTips } from "./HoverTips";

// Every object on the reentry watch as one dot at the lowest point of its
// orbit, on a linear altitude scale with Earth at the bottom, so "how close to
// the end" reads as height. Rows are 10 km bands; a busy band's dots wrap.

const STEP_KM = 10;
const FLOOR_KM = 100;

export const REENTRY_DOT: Record<Reentry["status"], string> = {
  imminent: "bg-danger",
  decaying: "bg-warning",
  low: "bg-[#6b7aa3]",
};

const ROW_TINT: Record<Reentry["status"], string> = {
  imminent: "bg-danger/[0.06]",
  decaying: "bg-warning/[0.035]",
  low: "",
};

const LINES: Record<number, string> = {
  400: "400 km · the watch starts here; the ISS flies just above",
  300: "300 km · below this, weeks to months left",
  180: "180 km · below this, only days left",
  120: "~120 km · point of no return",
  100: "100 km · Kármán line, where space begins",
};

const statusAt = (km: number): Reentry["status"] => (km < 180 ? "imminent" : km < 300 ? "decaying" : "low");

function Line({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span className="w-8 shrink-0" />
      <span className="h-px w-3 shrink-0 bg-line-strong" />
      <span className="min-w-0 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">{text}</span>
      <span className="h-px min-w-4 flex-1 bg-line-strong" />
    </div>
  );
}

function Dot({ r, snapshot }: { r: Reentry; snapshot: string | null }) {
  const down = expectedReentry(r.est_days, snapshot);
  const sub = [
    `lowest ${Math.round(Number(r.perigee_km))} km`,
    `highest ${Math.round(Number(r.apogee_km)).toLocaleString("en-US")} km`,
    down && `down ${down.label}`,
  ]
    .filter(Boolean)
    .join(" · ");
  // Out of the tab order: the list beside the chart carries the same links.
  const props = { "data-tip": r.name, "data-tip-sub": sub, className: "group grid h-3 w-3 place-items-center" };
  const mark = (
    <span
      className={`h-2 w-2 rounded-full ring-2 ring-surface transition-transform duration-150 group-hover:scale-150 ${REENTRY_DOT[r.status] ?? REENTRY_DOT.low}`}
    />
  );
  return r.slug ? (
    <Link href={`/satellites/${r.slug}`} tabIndex={-1} {...props}>
      {mark}
    </Link>
  ) : (
    <span {...props}>{mark}</span>
  );
}

function summary(items: Reentry[]): string {
  const counts = REENTRY_BANDS.map((b) => `${items.filter((r) => r.status === b.key).length} ${b.range}`).join(", ");
  const lowest = items.reduce((a, b) => (Number(b.perigee_km) < Number(a.perigee_km) ? b : a));
  return `Altitude chart of ${items.length} objects by the lowest point of their orbit: ${counts}. Lowest: ${lowest.name} at ${Math.round(Number(lowest.perigee_km))} km.`;
}

export function ReentryLadder({ items, snapshot }: { items: Reentry[]; snapshot: string | null }) {
  if (!items.length) return null;

  // The API returns only the lowest 120, so a full list has cut the 300–400 km
  // band short. Stop the scale at the data there rather than draw empty rows
  // that would read as "nothing up here".
  const truncated = items.length >= REENTRY_LIMIT;
  const highest = Math.max(...items.map((r) => Number(r.perigee_km)));
  const top = truncated ? Math.min(400, Math.ceil(highest / STEP_KM) * STEP_KM) : 400;

  const rows: number[] = [];
  for (let lo = top - STEP_KM; lo >= FLOOR_KM; lo -= STEP_KM) rows.push(lo);
  const byRow = new Map<number, Reentry[]>();
  for (const r of [...items].sort((a, b) => Number(a.perigee_km) - Number(b.perigee_km))) {
    const lo = Math.max(FLOOR_KM, Math.floor(Number(r.perigee_km) / STEP_KM) * STEP_KM);
    byRow.set(lo, [...(byRow.get(lo) ?? []), r]);
  }

  return (
    <figure>
      <div className="mb-5 flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink-3">
        {REENTRY_BANDS.map((b) => (
          <span key={b.key} className="inline-flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${REENTRY_DOT[b.key]}`} />
            {b.label}
            <span className="text-ink-4">{b.range}</span>
          </span>
        ))}
      </div>

      <HoverTips label={summary(items)}>
        {truncated && (
          <p className="mb-1 pl-11 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-4">
            ↑ More sit higher, up to 400 km · only the lowest {REENTRY_LIMIT} are loaded
          </p>
        )}
        {rows.map((lo) => (
          <Fragment key={lo}>
            {LINES[lo + STEP_KM] && <Line text={LINES[lo + STEP_KM]} />}
            <div className={`flex items-end gap-3 ${ROW_TINT[statusAt(lo)]}`}>
              <span className="w-8 shrink-0 text-right font-mono text-[10px] leading-3 tabular-nums text-ink-4">
                {lo % 50 === 0 && !LINES[lo] ? lo : ""}
              </span>
              <div className="flex min-h-3 flex-1 flex-wrap">
                {(byRow.get(lo) ?? []).map((r) => (
                  <Dot key={`${r.name}-${r.perigee_km}`} r={r} snapshot={snapshot} />
                ))}
              </div>
            </div>
          </Fragment>
        ))}
        <Line text={LINES[FLOOR_KM]} />
        <div aria-hidden className="mt-1 h-8 bg-gradient-to-t from-accent-blue/25 via-accent-blue/[0.07] to-transparent" />
      </HoverTips>

      <figcaption className="mt-4 text-xs leading-relaxed text-ink-4">
        Each dot is one object, placed at the lowest point of its orbit. Hover for details; click to open it.
      </figcaption>
    </figure>
  );
}
