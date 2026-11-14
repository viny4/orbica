"use client";

// Every launch provider as a card with its launches per year since 1957, so a
// glance shows who flew when: the Soviet programme ending in 1991, SpaceX's
// climb. Split into who's flying now and who has retired; search, country and
// sort apply to both. Organisations that never launched are folded away.

import Link from "next/link";
import { useMemo, useState } from "react";
import type { AgenciesOverview, Provider } from "@/lib/api";
import { AgencyLogo } from "@/components/AgencyLogo";
import { Flag } from "@/components/Flag";
import { country } from "@/lib/flags";

type Sort = "flown" | "recent" | "name";
const FIRST = 1957;

const countryName = (code: string | null) => country(code)?.name ?? "International";
// Long official names ("China Aerospace Science and Technology Corporation")
// would truncate on a card; use the abbreviation there (full name on hover).
const label = (a: { abbrev: string | null; name: string }) => (a.name.length > 30 && a.abbrev ? a.abbrev : a.name);

export function AgenciesExplorer({ data, thisYear }: { data: AgenciesOverview; thisYear: number }) {
  const [q, setQ] = useState("");
  const [nation, setNation] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>("flown");

  const nations = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of data.providers) {
      const c = p.country_code && country(p.country_code) ? p.country_code : "INT";
      m.set(c, (m.get(c) ?? 0) + p.flown);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [data.providers]);

  const needle = q.trim().toLowerCase();
  const match = (a: { name: string; abbrev: string | null; country_code: string | null }) =>
    (!needle || a.name.toLowerCase().includes(needle) || (a.abbrev ?? "").toLowerCase().includes(needle)) &&
    (!nation || (nation === "INT" ? !country(a.country_code) : a.country_code === nation));

  const sorted = [...data.providers].filter(match).sort((a, b) =>
    sort === "name" ? a.name.localeCompare(b.name) : sort === "recent" ? b.last_12m - a.last_12m || b.flown - a.flown : b.flown - a.flown,
  );
  const active = sorted.filter((p) => p.last_year >= thisYear - 1 || p.upcoming > 0);
  const retired = sorted.filter((p) => !(p.last_year >= thisYear - 1 || p.upcoming > 0));
  const others = data.others.filter(match);
  const maxYear = Math.max(1, ...data.providers.flatMap((p) => Object.values(p.years ?? {})));

  return (
    <div className="mt-16">
      {/* ── toolbar ── */}
      <div className="flex flex-wrap items-center gap-3 border-b border-line pb-4">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search providers…"
          aria-label="Search providers"
          className="w-full border border-line bg-transparent px-3 py-2 text-sm text-ink placeholder:text-ink-4 focus:border-accent/60 focus:outline-none sm:w-64"
        />
        <div className="flex items-center gap-1 border border-line p-1" role="group" aria-label="Sort">
          {([
            ["flown", "Most launches"],
            ["recent", "Last 12 months"],
            ["name", "A–Z"],
          ] as const).map(([k, l]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSort(k)}
              aria-pressed={sort === k}
              className={`px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider transition-colors ${sort === k ? "bg-accent/15 text-accent" : "text-ink-3 hover:text-ink"}`}
            >
              {l}
            </button>
          ))}
        </div>
        {(q || nation) && (
          <button type="button" onClick={() => { setQ(""); setNation(null); }} className="ml-auto font-mono text-[10px] uppercase tracking-[0.2em] text-ink-4 hover:text-ink">
            Clear
          </button>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Country">
        {nations.map(([code, n]) => {
          const on = nation === code;
          return (
            <button
              key={code}
              type="button"
              onClick={() => setNation(on ? null : code)}
              aria-pressed={on}
              title={`${countryName(code === "INT" ? null : code)}: ${n.toLocaleString("en-US")} launches`}
              className={`inline-flex items-center gap-1.5 border px-2 py-1 text-xs transition-colors ${on ? "border-accent text-ink" : "border-line text-ink-3 hover:text-ink"}`}
            >
              {code !== "INT" && <Flag code={code} className="h-2.5 w-3.5 rounded-[1px]" />}
              {code === "INT" ? "International" : countryName(code)}
            </button>
          );
        })}
      </div>

      <Group title="Flying now" note="Launched this year or last, or has a launch scheduled" items={active} maxYear={maxYear} thisYear={thisYear} />
      <Group title="No longer flying" note="Their last launch was before last year" items={retired} maxYear={maxYear} thisYear={thisYear} />

      {sorted.length === 0 && others.length === 0 && <p className="py-16 text-center text-ink-4">No providers match.</p>}

      {others.length > 0 && (
        <details className="group mt-16 border-t border-line pt-6">
          <summary className="cursor-pointer list-none">
            <span className="font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">
              <span className="mr-1 inline-block transition-transform group-open:rotate-90">›</span>
              {others.length} more organisations
            </span>
            <span className="mt-1 block text-sm text-ink-4">Satellite operators, manufacturers and agencies in the directory that have never launched a rocket themselves.</span>
          </summary>
          <ul className="mt-6 grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
            {others.map((a) => (
              <li key={a.id}>
                <Link href={`/agencies/${a.slug}`} className="group/o flex items-center gap-2 py-1 text-sm text-ink-3 hover:text-accent">
                  <Flag code={a.country_code} className="h-2.5 w-3.5 shrink-0 rounded-[1px]" />
                  <span className="truncate">{a.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Group({ title, note, items, maxYear, thisYear }: { title: string; note: string; items: Provider[]; maxYear: number; thisYear: number }) {
  if (!items.length) return null;
  return (
    <section className="mt-12" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-2xl font-light text-ink">
          {title} <span className="ml-2 font-mono text-sm text-ink-4">{items.length}</span>
        </h2>
        <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-4">{note}</span>
      </div>
      <ul className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((p) => (
          <li key={p.id}>
            <ProviderCard p={p} maxYear={maxYear} thisYear={thisYear} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ProviderCard({ p, maxYear, thisYear }: { p: Provider; maxYear: number; thisYear: number }) {
  const rate = p.flown ? Math.round((p.successes / p.flown) * 100) : null;
  const span = p.first_year === p.last_year ? `${p.first_year}` : `${p.first_year}–${p.last_year >= thisYear - 1 ? "now" : p.last_year}`;
  return (
    <Link href={`/agencies/${p.slug}`} className="group flex h-full flex-col border border-line bg-surface/40 p-5 transition-colors hover:border-accent/50 hover:bg-surface">
      <div className="flex items-start gap-3">
        <div className="relative shrink-0">
          <AgencyLogo src={p.logo_url} name={p.name} className="h-11 w-11" />
          <Flag code={p.country_code} className="absolute -bottom-1 -right-1 h-3 w-4 rounded-[2px] ring-1 ring-surface" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-ink transition-colors group-hover:text-accent" title={p.name}>{label(p)}</div>
          <div className="mt-0.5 truncate font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">
            {[p.agency_type, span].filter(Boolean).join(" · ")}
          </div>
        </div>
        <div className="text-right">
          <div className="text-2xl font-light tabular-nums text-ink">{p.flown.toLocaleString("en-US")}</div>
          <div className="font-mono text-[9px] uppercase tracking-[0.16em] text-ink-4">launches</div>
        </div>
      </div>

      <Spark years={p.years} maxYear={maxYear} thisYear={thisYear} />

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-4">
        {rate != null && <span><span className="text-ink-2">{rate}%</span> success</span>}
        {p.last_12m > 0 && <span><span className="text-ink-2">{p.last_12m}</span> in the last year</span>}
        {p.upcoming > 0 && <span><span className="text-accent">{p.upcoming}</span> scheduled</span>}
      </div>
    </Link>
  );
}

/** Launches per year, 1957 → now, on a shared scale so cards compare honestly. */
function Spark({ years, maxYear, thisYear }: { years: Record<string, number> | null; maxYear: number; thisYear: number }) {
  const n = thisYear - FIRST + 1;
  const W = 280;
  const H = 34;
  const slot = W / n;
  // square-root scale: small providers stay visible next to the giants
  const h = (v: number) => (v ? Math.max(1.5, Math.sqrt(v / maxYear) * H) : 0);
  return (
    <svg viewBox={`0 0 ${W} ${H + 10}`} className="mt-4 block h-auto w-full" aria-hidden>
      <line x1={0} x2={W} y1={H} y2={H} stroke="rgb(244 237 224 / 0.12)" />
      {Object.entries(years ?? {}).map(([y, v]) => {
        const i = Number(y) - FIRST;
        if (i < 0 || i >= n) return null;
        const bh = h(v);
        return <rect key={y} x={i * slot + 0.25} y={H - bh} width={Math.max(1, slot - 0.75)} height={bh} rx={0.6} className="fill-accent-blue/75 transition-colors group-hover:fill-accent" />;
      })}
      {[1960, 1980, 2000, 2020].map((t) => (
        <text key={t} x={(t - FIRST) * slot} y={H + 9} fontSize="7" fill="rgb(244 237 224 / 0.35)" fontFamily="var(--font-mono, monospace)">
          {t}
        </text>
      ))}
    </svg>
  );
}
