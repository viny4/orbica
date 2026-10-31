import Link from "next/link";
import type { Conjunction, Reentry } from "@/lib/api";
import {
  expectedReentry,
  fmtMiss,
  fmtUtc,
  fmtUtcDay,
  geometry,
  isStretched,
  lifetime,
  reentryBand,
  type StormDay,
} from "@/lib/intel";
import { PASS_DOT } from "./ApproachChart";
import { REENTRY_DOT } from "./ReentryLadder";
import { RelTime } from "./RelTime";

// List rows for the intel pages. They double as each chart's table view, so
// the dot beside each row matches its mark in the chart.

export function SatName({ slug, name }: { slug: string | null; name: string }) {
  return slug ? (
    <Link href={`/satellites/${slug}`} className="transition-colors hover:text-accent">
      {name}
    </Link>
  ) : (
    <span>{name}</span>
  );
}

export function ConjunctionRow({ c }: { c: Conjunction }) {
  const miss = Number(c.miss_km);
  const rel = Number(c.rel_speed_kms);
  const g = geometry(rel);
  return (
    <li className="flex items-center justify-between gap-4 py-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 font-light">
          <SatName slug={c.sat_a_slug} name={c.sat_a_name} />
          <span aria-hidden className="text-ink-4">
            ⇄
          </span>
          <span className="sr-only">and</span>
          <SatName slug={c.sat_b_slug} name={c.sat_b_name} />
        </div>
        <div className="mt-1 font-mono text-[11px] text-ink-4">
          {fmtUtc(c.tca)}
          <RelTime iso={c.tca} />
          {" · "}
          {g.label.toLowerCase()} at {rel.toFixed(1)} km/s
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        <span aria-hidden className={`h-2 w-2 rounded-full ${miss < 1 ? PASS_DOT.close : PASS_DOT.other}`} />
        <span className="font-mono text-base tabular-nums text-ink">{fmtMiss(miss)}</span>
      </div>
    </li>
  );
}

export function ReentryRow({ r, snapshot }: { r: Reentry; snapshot: string | null }) {
  const down = expectedReentry(r.est_days, snapshot);
  const band = reentryBand(r.status);
  return (
    <li className="flex items-center justify-between gap-4 py-3.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5 font-light">
          <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${REENTRY_DOT[r.status] ?? REENTRY_DOT.low}`} />
          <span className="truncate">
            <SatName slug={r.slug} name={r.name} />
          </span>
        </div>
        <div className="mt-1 pl-[18px] font-mono text-[11px] text-ink-4">
          lowest {Math.round(Number(r.perigee_km))} km · highest {Math.round(Number(r.apogee_km)).toLocaleString("en-US")} km
          {isStretched(r) && <span title="Only grazes the air near its lowest point, so it may last longer than estimated"> · stretched orbit</span>}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className="font-mono text-sm tabular-nums text-ink">
          {down?.label ?? (r.est_days != null ? lifetime(Number(r.est_days)) : "—")}
        </div>
        <div className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">{band.label}</div>
      </div>
    </li>
  );
}

const STORM_WORD = ["", "minor", "moderate", "strong", "severe", "extreme"];

/** Storm days, newest first: the strongest level reached and how many alerts it drew. */
export function StormList({ days }: { days: StormDay[] }) {
  return (
    <ul className="divide-y divide-line border-y border-line">
      {days.map((d) => (
        <li key={d.iso} className="flex items-baseline justify-between gap-4 py-3">
          <span className="w-14 shrink-0 font-mono text-xs tabular-nums text-ink-3">{fmtUtcDay(d.iso)}</span>
          <span className="flex-1 text-sm text-ink-2">
            <span className="text-ink">G{d.g}</span> · {STORM_WORD[d.g] ?? d.label} storm
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">
            {d.alerts} {d.alerts === 1 ? "alert" : "alerts"}
          </span>
        </li>
      ))}
    </ul>
  );
}
