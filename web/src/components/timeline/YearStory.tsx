"use client";

// A year in launches. One sentence says what kind of year it was; a calendar
// shows every launch day (hover to read it, click to see that day's flights);
// "who flew", the year's debut rockets and its failures sit beside it. Every
// one of those is a filter on the month-by-month list below, and picking a
// provider re-colours the calendar to just their launches.

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { getLaunchTitle, type YearLaunch, type YearStory as Story } from "@/lib/api";

type OutcomeFilter = "all" | "flown" | "failed" | "scheduled";
type Filter = { outcome: OutcomeFilter; agency: string | null; day: string | null };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS = 86_400_000;

const isFlown = (l: YearLaunch) => l.outcome !== "upcoming";
const isFailed = (l: YearLaunch) => l.outcome === "failure" || l.outcome === "partial_failure";
const dayKey = (iso: string) => iso.slice(0, 10); // launch_time is UTC ISO
const agencyOf = (l: YearLaunch) => l.agency_name ?? "Unknown provider";
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function matches(l: YearLaunch, f: Filter): boolean {
  if (f.agency && agencyOf(l) !== f.agency) return false;
  if (f.day && dayKey(l.launch_time) !== f.day) return false;
  if (f.outcome === "flown") return isFlown(l);
  if (f.outcome === "failed") return isFailed(l);
  if (f.outcome === "scheduled") return !isFlown(l);
  return true;
}

export function YearStory({ story }: { story: Story }) {
  const { year, launches } = story;
  const [filter, setFilter] = useState<Filter>({ outcome: "all", agency: null, day: null });
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(new Date().toISOString().slice(0, 10)), []);

  const flown = launches.filter(isFlown);
  const failed = launches.filter(isFailed);
  const scheduled = launches.length - flown.length;
  const successes = flown.filter((l) => l.outcome === "success").length;
  const debuts = launches.filter((l) => l.debut);

  // Who flew: by flights flown, or scheduled when nothing has flown yet.
  const counted = flown.length ? flown : launches;
  const providers = useMemo(() => {
    const m = new Map<string, { name: string; abbrev: string | null; slug: string | null; n: number }>();
    for (const l of counted) {
      const k = agencyOf(l);
      const e = m.get(k) ?? { name: k, abbrev: l.agency_abbrev, slug: l.agency_slug, n: 0 };
      e.n++;
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [counted]);
  const countries = new Set(flown.map((l) => l.country_code).filter(Boolean)).size;
  const top = providers[0];

  // ── the sentence ──
  const current = year === new Date().getUTCFullYear() && flown.length > 0;
  let sentence: string;
  if (!flown.length) sentence = `${plural(launches.length, "launch", "launches")} ${launches.length === 1 ? "is" : "are"} scheduled for ${year} so far.`;
  else if (current)
    sentence = `So far in ${year}, ${plural(flown.length, "rocket")} ${flown.length === 1 ? "has" : "have"} flown${failed.length ? ` and ${failed.length} failed` : ""}, with ${scheduled} more scheduled.`;
  else sentence = `In ${year}, ${plural(flown.length, "rocket")} flew${failed.length ? ` and ${failed.length} failed` : ", without a single failure"}.`;
  let sentence2 = "";
  if (top && flown.length > 1) {
    const share = Math.round((top.n / flown.length) * 100);
    sentence2 = `${top.name} flew ${top.n} of them${share >= 25 ? ` — ${share}%` : ""}.`;
  }
  if (!current && flown.length && story.prev_flown) {
    const d = Math.round(((flown.length - story.prev_flown) / story.prev_flown) * 100);
    if (Math.abs(d) >= 3) sentence2 += ` That's ${Math.abs(d)}% ${d > 0 ? "more" : "fewer"} than ${year - 1}.`;
  }

  const shown = launches.filter((l) => matches(l, filter));
  const byMonth = MONTHS.map((_, m) => shown.filter((l) => new Date(l.launch_time).getUTCMonth() === m));
  const active = filter.outcome !== "all" || filter.agency || filter.day;
  // Picking a day or "all failures" jumps to the list; picking a provider
  // stays put so you can watch the calendar re-colour.
  const set = (patch: Partial<Filter>, jump = true) => {
    setFilter((f) => ({ ...f, ...patch }));
    if (jump) document.getElementById("launches")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <>
      {/* ── the year in a sentence ─────────────────────────────────────── */}
      <p className="mt-6 max-w-3xl text-xl font-light leading-relaxed text-ink-2 sm:text-2xl">
        {sentence} {sentence2}
      </p>
      <dl className="mt-10 grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-5">
        <Stat label={current ? "Flown so far" : "Flown"} value={flown.length || "—"} />
        <Stat label="Success rate" value={flown.length ? `${Math.round((successes / flown.length) * 100)}%` : "—"} />
        <Stat label="Providers" value={new Set(counted.map(agencyOf)).size} />
        <Stat label="Countries" value={countries || "—"} />
        <Stat label="New rockets" value={debuts.length} accent={debuts.length > 0} />
      </dl>

      {/* ── calendar ───────────────────────────────────────────────────── */}
      <section className="mt-14" aria-labelledby="cal-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="cal-title" className="font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">
            Every launch day{filter.agency ? ` · ${filter.agency}` : ""}
          </h2>
          <Legend current={current} />
        </div>
        <Calendar
          year={year}
          launches={filter.agency ? launches.filter((l) => agencyOf(l) === filter.agency) : launches}
          selected={filter.day}
          today={today}
          onPick={(day) => set({ day: filter.day === day ? null : day, outcome: "all" })}
        />
      </section>

      {/* ── who flew · debuts · failures ───────────────────────────────── */}
      <div className="mt-14 grid gap-10 lg:grid-cols-3">
        <section aria-labelledby="who-title">
          <h2 id="who-title" className="font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">Who flew</h2>
          <ul className="mt-4 space-y-1">
            {providers.slice(0, 8).map((p) => {
              const on = filter.agency === p.name;
              return (
                <li key={p.name}>
                  <button
                    type="button"
                    onClick={() => set({ agency: on ? null : p.name, day: null }, false)}
                    aria-pressed={on}
                    className={`group w-full px-2 py-1.5 text-left transition-colors ${on ? "bg-accent/10" : "hover:bg-surface"}`}
                  >
                    <span className="flex items-baseline justify-between gap-3 text-sm">
                      <span className={`truncate ${on ? "text-ink" : "text-ink-2"}`}>{p.name}</span>
                      <span className="font-mono tabular-nums text-ink-3">{p.n}</span>
                    </span>
                    <span className="mt-1 block h-1 bg-line">
                      <span className={`block h-full ${on ? "bg-accent" : "bg-accent-blue/70 group-hover:bg-accent-blue"}`} style={{ width: `${(p.n / providers[0].n) * 100}%` }} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {providers.length > 8 && <p className="mt-2 px-2 text-xs text-ink-4">and {plural(providers.length - 8, "more provider")}</p>}
        </section>

        <section aria-labelledby="debut-title">
          <h2 id="debut-title" className="font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">First flights</h2>
          {debuts.length ? (
            <ul className="mt-4 divide-y divide-line">
              {debuts.slice(0, 8).map((l) => (
                <li key={l.id}>
                  <Link href={`/launches/${l.id}`} className="group flex items-baseline justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-ink-2 group-hover:text-accent">{l.rocket_name}</span>
                      <span className="block truncate text-xs text-ink-4">{l.agency_name}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-ink-4">{shortDate(l.launch_time)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-ink-4">No new rockets flew this year.</p>
          )}
        </section>

        <section aria-labelledby="fail-title">
          <h2 id="fail-title" className="font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">What failed</h2>
          {failed.length ? (
            <ul className="mt-4 divide-y divide-line">
              {failed.slice(0, 5).map((l) => (
                <li key={l.id}>
                  <Link href={`/launches/${l.id}`} className="group block py-2">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-ink-2 group-hover:text-accent">{getLaunchTitle(l.mission_name, l.name, l.rocket_name)}</span>
                      <span className="shrink-0 font-mono text-[11px] text-ink-4">{shortDate(l.launch_time)}</span>
                    </span>
                    {l.failure_reason && <span className="mt-0.5 line-clamp-2 text-xs leading-snug text-ink-4">{l.failure_reason}</span>}
                  </Link>
                </li>
              ))}
              {failed.length > 5 && (
                <li>
                  <button type="button" onClick={() => set({ outcome: "failed", agency: null, day: null })} className="py-2 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-4 hover:text-ink">
                    All {failed.length} failures →
                  </button>
                </li>
              )}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-ink-4">{flown.length ? "Nothing failed. A perfect year." : "Nothing has flown yet."}</p>
          )}
        </section>
      </div>

      {/* ── the list, month by month ───────────────────────────────────── */}
      <section id="launches" className="mt-16 scroll-mt-24" aria-labelledby="list-title">
        <div className="flex flex-wrap items-center gap-2 border-b border-line pb-4">
          <h2 id="list-title" className="mr-3 font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">
            {plural(shown.length, "launch", "launches")}
          </h2>
          {(["all", "flown", "failed", "scheduled"] as const)
            .filter((o) => o !== "scheduled" || scheduled > 0)
            .filter((o) => o !== "failed" || failed.length > 0)
            .map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => setFilter((f) => ({ ...f, outcome: o }))}
                aria-pressed={filter.outcome === o}
                className={`border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.18em] transition-colors ${
                  filter.outcome === o ? "border-accent bg-accent text-void" : "border-line text-ink-3 hover:text-ink"
                }`}
              >
                {o}
              </button>
            ))}
          {filter.agency && <Pill onClear={() => setFilter((f) => ({ ...f, agency: null }))}>{filter.agency}</Pill>}
          {filter.day && <Pill onClear={() => setFilter((f) => ({ ...f, day: null }))}>{longDate(filter.day)}</Pill>}
          {active && (
            <button type="button" onClick={() => setFilter({ outcome: "all", agency: null, day: null })} className="ml-auto font-mono text-[10px] uppercase tracking-[0.2em] text-ink-4 hover:text-ink">
              Clear filters
            </button>
          )}
        </div>

        {shown.length === 0 && <p className="py-10 text-center text-ink-4">No launches match these filters.</p>}
        {byMonth.map((ls, m) =>
          ls.length ? (
            <div key={m} className="grid gap-4 border-b border-line py-8 md:grid-cols-[10rem_minmax(0,1fr)]">
              <div>
                <h3 className="text-2xl font-light text-ink">{MONTHS[m]}</h3>
                <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-4">{plural(ls.length, "launch", "launches")}</p>
              </div>
              <ol className="grid gap-px sm:grid-cols-2 xl:grid-cols-3">
                {ls.map((l) => (
                  <li key={l.id}>
                    <LaunchCard l={l} />
                  </li>
                ))}
              </ol>
            </div>
          ) : null,
        )}
      </section>
    </>
  );
}

function LaunchCard({ l }: { l: YearLaunch }) {
  const title = getLaunchTitle(l.mission_name, l.name, l.rocket_name);
  const fail = isFailed(l);
  const sched = !isFlown(l);
  return (
    <Link href={`/launches/${l.id}`} className="group flex h-full items-center gap-3 p-2.5 transition-colors hover:bg-surface">
      <span className="grid w-9 shrink-0 place-items-center">
        {l.mission_patch_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={l.mission_patch_url} alt="" loading="lazy" className="h-9 w-9 object-contain" />
        ) : (
          <span className="font-mono text-lg font-light tabular-nums text-ink-3">{new Date(l.launch_time).getUTCDate()}</span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm text-ink group-hover:text-accent">{title}</span>
          {l.debut && <span className="shrink-0 border border-accent/50 px-1 font-mono text-[9px] uppercase tracking-[0.15em] text-accent">First flight</span>}
        </span>
        <span className="mt-0.5 flex items-center gap-2 text-xs text-ink-4">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${fail ? "bg-danger" : sched ? "border border-ink-4" : "bg-success"}`} aria-hidden />
          <span className="truncate">
            {shortDate(l.launch_time)} · {[l.rocket_name, l.agency_abbrev || l.agency_name].filter(Boolean).join(" · ")}
            {fail ? " · failed" : sched ? " · scheduled" : ""}
          </span>
        </span>
      </span>
    </Link>
  );
}

// ── calendar ────────────────────────────────────────────────────────────────

function Calendar({
  year,
  launches,
  selected,
  today,
  onPick,
}: {
  year: number;
  launches: YearLaunch[];
  selected: string | null;
  today: string | null;
  onPick: (day: string) => void;
}) {
  const [hover, setHover] = useState<{ day: string; x: number; y: number } | null>(null);
  const byDay = useMemo(() => {
    const m = new Map<string, YearLaunch[]>();
    for (const l of launches) {
      const k = dayKey(l.launch_time);
      m.set(k, [...(m.get(k) ?? []), l]);
    }
    return m;
  }, [launches]);

  // Weeks run Monday → Sunday; column 0 holds 1 January.
  const jan1 = Date.UTC(year, 0, 1);
  const lead = (new Date(jan1).getUTCDay() + 6) % 7;
  const days = (Date.UTC(year + 1, 0, 1) - jan1) / DAY_MS;
  const weeks = Math.ceil((lead + days) / 7);
  const C = 13; // cell pitch
  const S = 11; // cell size (2px gap)
  const LEFT = 22;
  const TOP = 16;
  const W = LEFT + weeks * C;
  const H = TOP + 7 * C;

  const cells = Array.from({ length: days }, (_, i) => {
    const t = jan1 + i * DAY_MS;
    const key = new Date(t).toISOString().slice(0, 10);
    const col = Math.floor((lead + i) / 7);
    const row = (lead + i) % 7;
    return { key, x: LEFT + col * C, y: TOP + row * C, month: new Date(t).getUTCMonth(), date: new Date(t).getUTCDate() };
  });

  const hoverLaunches = hover ? byDay.get(hover.day) ?? [] : [];

  return (
    <div className="relative mt-4" onPointerLeave={() => setHover(null)}>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full min-w-[640px]" role="img" aria-label={`Calendar of ${year}'s launch days`}>
          {/* month labels at each month's first week */}
          {cells
            .filter((c) => c.date === 1)
            .map((c) => (
              <text key={c.key} x={c.x} y={10} fontSize="8" fill="rgb(242 245 248 / 0.5)" fontFamily="var(--font-mono, monospace)">
                {MONTHS[c.month].slice(0, 3)}
              </text>
            ))}
          {["Mon", "Wed", "Fri"].map((d, i) => (
            <text key={d} x={0} y={TOP + (i * 2) * C + 8.5} fontSize="7" fill="rgb(242 245 248 / 0.4)" fontFamily="var(--font-mono, monospace)">
              {d}
            </text>
          ))}
          {cells.map((c) => {
            const ls = byDay.get(c.key) ?? [];
            const flownN = ls.filter(isFlown).length;
            const schedN = ls.length - flownN;
            const fail = ls.some(isFailed);
            const on = selected === c.key || hover?.day === c.key;
            // sequential: one hue, more launches → stronger
            const fill = flownN ? `rgb(138 148 163 / ${[0, 0.35, 0.6, 0.82, 1][Math.min(flownN, 4)]})` : "rgb(242 245 248 / 0.05)";
            return (
              <g
                key={c.key}
                onPointerEnter={() => setHover({ day: c.key, x: c.x + S / 2, y: c.y })}
                onClick={() => ls.length && onPick(c.key)}
                className={ls.length ? "cursor-pointer" : undefined}
              >
                <rect x={c.x} y={c.y} width={S} height={S} rx={2} fill={fill} />
                {schedN > 0 && !flownN && <rect x={c.x + 0.75} y={c.y + 0.75} width={S - 1.5} height={S - 1.5} rx={1.5} fill="none" stroke="rgb(138 148 163 / 0.7)" strokeWidth={1} strokeDasharray="2 1.5" />}
                {fail && <circle cx={c.x + S / 2} cy={c.y + S / 2} r={2} fill="#ff4d79" />}
                {c.key === today && <rect x={c.x - 1} y={c.y - 1} width={S + 2} height={S + 2} rx={2.5} fill="none" stroke="#7cc4ff" strokeWidth={1.2} />}
                {on && <rect x={c.x - 1.5} y={c.y - 1.5} width={S + 3} height={S + 3} rx={3} fill="none" stroke="#f2f5f8" strokeWidth={1.4} />}
              </g>
            );
          })}
        </svg>
      </div>

      {hover && (
        <div
          className="pointer-events-none absolute z-10 w-64 -translate-x-1/2 border border-line-strong bg-void/95 px-3 py-2.5 shadow-xl backdrop-blur"
          style={{ left: `${Math.min(85, Math.max(15, (hover.x / W) * 100))}%`, top: `calc(${((hover.y + C) / H) * 100}% + 8px)` }}
          role="status"
        >
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm text-ink">{longDate(hover.day)}</span>
            <span className="font-mono text-[10px] text-ink-3">{hoverLaunches.length ? plural(hoverLaunches.length, "launch", "launches") : "no launches"}</span>
          </div>
          {hoverLaunches.slice(0, 4).map((l) => (
            <div key={l.id} className="mt-1 flex items-center gap-2 text-xs text-ink-3">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${isFailed(l) ? "bg-danger" : isFlown(l) ? "bg-success" : "border border-ink-4"}`} />
              <span className="truncate">{getLaunchTitle(l.mission_name, l.name, l.rocket_name)}</span>
            </div>
          ))}
          {hoverLaunches.length > 4 && <div className="mt-1 text-xs text-ink-4">+{hoverLaunches.length - 4} more</div>}
          {hoverLaunches.length > 0 && <div className="mt-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-ink-4">Click to list them</div>}
        </div>
      )}
    </div>
  );
}

function Legend({ current }: { current: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-4 font-mono text-[10px] text-ink-4">
      <span className="flex items-center gap-1">
        Fewer
        {[0.35, 0.6, 0.82, 1].map((a) => (
          <span key={a} className="h-2.5 w-2.5 rounded-[2px]" style={{ background: `rgb(138 148 163 / ${a})` }} />
        ))}
        More
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-danger" /> Failure
      </span>
      {current && (
        <>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px] border border-dashed border-accent-blue" /> Scheduled
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px] border border-accent" /> Today
          </span>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: React.ReactNode; accent?: boolean }) {
  return (
    <div className="bg-void px-5 py-4">
      <dt className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">{label}</dt>
      <dd className={`mt-1.5 text-3xl font-light tabular-nums ${accent ? "text-accent" : "text-ink"}`}>{value}</dd>
    </div>
  );
}

function Pill({ children, onClear }: { children: React.ReactNode; onClear: () => void }) {
  return (
    <button type="button" onClick={onClear} className="inline-flex items-center gap-1.5 border border-accent/60 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.15em] text-accent hover:bg-accent/10">
      {children} <span aria-hidden>×</span>
      <span className="sr-only">Remove filter</span>
    </button>
  );
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
