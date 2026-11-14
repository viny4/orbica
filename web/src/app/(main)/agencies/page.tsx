import Link from "next/link";
import type { Metadata } from "next";
export const runtime = "edge";

import { api, type Provider } from "@/lib/api";
import { EmptyState, safe } from "@/components/EmptyState";
import { AgenciesExplorer } from "@/components/agencies/AgenciesExplorer";
import { AgencyLogo } from "@/components/AgencyLogo";

export const metadata: Metadata = {
  title: "Agencies — Orbica",
  description: "Every organisation that has launched rockets to orbit since 1957: who flies now, who led each decade, and their launch records.",
};

const shortName = (p: Provider) => (p.name.length > 22 && p.abbrev ? p.abbrev : p.name);

// Who launches to space, then and now: one sentence on today, the leader of
// every decade since Sputnik, then every provider (AgenciesExplorer).
export default async function AgenciesPage() {
  const data = await safe(api.agenciesOverview(), null);
  const thisYear = new Date().getUTCFullYear();

  if (!data || data.providers.length === 0) {
    return (
      <div>
        <p className="eyebrow">Launch providers</p>
        <h1 className="mt-4 text-title font-light">Agencies</h1>
        <div className="mt-10">
          <EmptyState message="The agency directory is unavailable right now — please try again shortly." />
        </div>
      </div>
    );
  }

  const { providers } = data;
  const recent = providers.filter((p) => p.last_12m > 0).sort((a, b) => b.last_12m - a.last_12m);
  const recentTotal = recent.reduce((n, p) => n + p.last_12m, 0);
  const lead = recent[0];
  const leadShare = lead ? Math.round((lead.last_12m / recentTotal) * 100) : 0;

  // The provider with the most launches in each decade.
  const decades: { decade: number; p: Provider; n: number; share: number }[] = [];
  for (let d = 1950; d <= thisYear; d += 10) {
    let best: Provider | null = null;
    let bestN = 0;
    let total = 0;
    for (const p of providers) {
      let n = 0;
      for (const [y, v] of Object.entries(p.years ?? {})) if (Number(y) >= d && Number(y) < d + 10) n += v;
      total += n;
      if (n > bestN) [best, bestN] = [p, n];
    }
    if (best && total) decades.push({ decade: d, p: best, n: bestN, share: Math.round((bestN / total) * 100) });
  }

  return (
    <div>
      {/* ── Hero: today, in two sentences ──────────────────────────────── */}
      <header>
        <p className="eyebrow">Launch providers · since 1957</p>
        <h1 className="mt-4 max-w-4xl text-[clamp(2rem,1.2rem+3vw,3.75rem)] font-light leading-[1.05] tracking-tight">
          <span className="text-accent">{providers.length}</span> organisations have flown orbital rockets.
        </h1>
        {lead && (
          <p className="mt-5 max-w-3xl text-lg font-light leading-relaxed text-ink-2 sm:text-xl">
            In the last 12 months, {recent.length} of them launched {recentTotal.toLocaleString("en-US")} times.{" "}
            <Link href={`/agencies/${lead.slug}`} className="text-ink underline decoration-line-strong underline-offset-4 hover:text-accent hover:decoration-accent">
              {lead.name}
            </Link>{" "}
            flew {lead.last_12m} of them — {leadShare}%{leadShare > 50 ? ", more than everyone else combined" : ""}.
          </p>
        )}
      </header>

      {/* ── Who led each decade ────────────────────────────────────────── */}
      <section className="mt-12" aria-labelledby="leaders-title">
        <h2 id="leaders-title" className="font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">Who led each decade</h2>
        <ol className="mt-4 grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4 lg:grid-cols-8">
          {decades.map(({ decade, p, n, share }) => (
            <li key={decade} className="bg-void">
              <Link href={`/agencies/${p.slug}`} className="group flex h-full flex-col gap-3 p-4 transition-colors hover:bg-surface">
                <span className="font-mono text-xs text-ink-4">{decade}s</span>
                <AgencyLogo src={p.logo_url} name={p.name} className="h-9 w-9" />
                <span className="text-sm leading-snug text-ink group-hover:text-accent" title={p.name}>{shortName(p)}</span>
                <span className="mt-auto font-mono text-[10px] uppercase tracking-[0.14em] text-ink-4">
                  <span className="text-ink-2">{share}%</span> · {n.toLocaleString("en-US")} launches
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      {/* ── Today's top 8, as bars ─────────────────────────────────────── */}
      {recent.length > 0 && (
        <section className="mt-12" aria-labelledby="now-title">
          <h2 id="now-title" className="font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">The last 12 months</h2>
          <ul className="mt-4 grid gap-x-10 gap-y-2 md:grid-cols-2">
            {recent.slice(0, 8).map((p) => (
              <li key={p.id}>
                <Link href={`/agencies/${p.slug}`} className="group block">
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate text-ink-2 group-hover:text-accent" title={p.name}>{p.name}</span>
                    <span className="font-mono tabular-nums text-ink-3">{p.last_12m}</span>
                  </span>
                  <span className="mt-1 block h-1.5 bg-line">
                    <span className="block h-full bg-accent-blue/75 transition-colors group-hover:bg-accent" style={{ width: `${(p.last_12m / recent[0].last_12m) * 100}%` }} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <AgenciesExplorer data={data} thisYear={thisYear} />
    </div>
  );
}
