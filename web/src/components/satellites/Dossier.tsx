// Building blocks for the satellite "dossier" page: a framed panel with corner
// brackets, a vertical mission timeline, and the one-sentence summary written
// from the record. Server components (no client JS).

import type { ReactNode } from "react";

/** Panel with a hairline frame, corner brackets and a mono title row. */
export function DossierPanel({ title, index, children, tone }: { title: string; index?: string; children: ReactNode; tone?: "danger" }) {
  const corner = `absolute h-3 w-3 ${tone === "danger" ? "border-danger/70" : "border-accent/70"}`;
  return (
    <section className="relative border border-line bg-surface/60 p-5 sm:p-6">
      <span aria-hidden className={`${corner} -left-px -top-px border-l border-t`} />
      <span aria-hidden className={`${corner} -right-px -top-px border-r border-t`} />
      <span aria-hidden className={`${corner} -bottom-px -left-px border-b border-l`} />
      <span aria-hidden className={`${corner} -bottom-px -right-px border-b border-r`} />
      <h2 className={`mb-4 flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.28em] ${tone === "danger" ? "text-danger/80" : "text-ink-3"}`}>
        {index && <span className="text-ink-4">{index}</span>}
        {title}
      </h2>
      {children}
    </section>
  );
}

export type TimelineStep = { label: string; date?: string | null; detail?: ReactNode; state: "done" | "now" | "end" };

/** Vertical mission timeline: launch → in orbit (now) → end of mission. */
export function MissionTimeline({ steps }: { steps: TimelineStep[] }) {
  const shown = steps.filter((s) => s.date || s.detail);
  if (!shown.length) return null;
  return (
    <ol className="relative ml-1.5 border-l border-line-strong">
      {shown.map((s, i) => (
        <li key={i} className="relative pb-6 pl-6 last:pb-0">
          <span
            aria-hidden
            className={`absolute -left-[5px] top-1 h-2.5 w-2.5 rounded-full ${
              s.state === "now" ? "bg-success shadow-[0_0_0_4px_rgb(52_211_153/0.15)]" : s.state === "end" ? "bg-danger" : "bg-accent"
            }`}
          />
          {s.state === "now" && <span aria-hidden className="absolute -left-[5px] top-1 h-2.5 w-2.5 animate-ping rounded-full bg-success/60" />}
          <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3">{s.label}</div>
          {s.date && <div className="mt-1 text-sm text-ink">{s.date}</div>}
          {s.detail && <div className="mt-1 text-sm leading-relaxed text-ink-2">{s.detail}</div>}
        </li>
      ))}
    </ol>
  );
}

/** Big number + label, for the hero stat strip. */
export function DossierStat({ label, value, unit, accent }: { label: string; value: ReactNode; unit?: string; accent?: boolean }) {
  return (
    <div className="bg-surface px-5 py-4">
      <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">{label}</div>
      <div className={`mt-2 text-3xl font-light tabular-nums ${accent ? "text-accent" : "text-ink"}`}>
        {value}
        {unit && <span className="ml-1 font-mono text-xs uppercase tracking-[0.14em] text-ink-3">{unit}</span>}
      </div>
    </div>
  );
}

const article = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");

/** One plain-English sentence (or two) built only from fields we hold. */
export function summarySentence(sat: Record<string, any>, extras: { rocket?: string | null; site?: string | null; launchDate?: string | null; defunct: boolean; deepSpace: boolean }): string {
  const name = String(sat.name);
  const purpose = sat.purpose ? String(sat.purpose).toLowerCase() : null;
  const owner = sat.operator_name || sat.owner_info?.name || null;
  let s = purpose ? `${name} is ${article(purpose)} ${purpose} ${purpose.includes("satellite") ? "" : "spacecraft"}`.replace(/\s+/g, " ").trim() : `${name} is a catalogued spacecraft`;
  if (owner) s += ` operated by ${owner}`;
  s += ".";
  if (extras.launchDate) {
    s += ` It launched on ${extras.launchDate}`;
    if (extras.rocket) s += ` aboard ${extras.rocket}`;
    if (extras.site) s += ` from ${extras.site}`;
    s += ".";
  }
  if (extras.deepSpace) {
    s += ` It travels beyond Earth orbit (${sat.orbit_type}).`;
  } else if (sat.altitude_periapsis_km && sat.period_minutes) {
    const lo = Math.round(Number(sat.altitude_periapsis_km));
    const hi = Math.round(Number(sat.altitude_apoapsis_km ?? lo));
    const alt = Math.abs(hi - lo) < 60 ? `about ${Math.round((lo + hi) / 2).toLocaleString()} km up` : `between ${lo.toLocaleString()} and ${hi.toLocaleString()} km up`;
    s += ` ${extras.defunct ? "It flew" : "It flies"} ${alt}, circling Earth every ${Number(sat.period_minutes).toFixed(0)} minutes.`;
  }
  if (sat.reentry_date && !extras.deepSpace) s += " It has since reentered the atmosphere.";
  return s;
}
