// Building blocks shared by the entity pages (rockets, agencies, launch
// sites): a hero over the entity's real image, a statistics strip, sections,
// launch lists and image cards. One visual language across the site:
// near-black, white type, a single ice-blue accent, real imagery.

import Link from "next/link";
import type { ReactNode } from "react";
import { EntityImage } from "@/components/EntityImage";
import type { ResolvedImage } from "@/lib/images";

export function EntityHero({
  image,
  imageAlt,
  eyebrow,
  title,
  sentence,
  facts,
  actions,
  corner,
  back,
}: {
  image: ResolvedImage | null;
  imageAlt: string;
  eyebrow: ReactNode;
  title: string;
  sentence?: ReactNode;
  facts?: { label: string; value: ReactNode }[];
  actions?: ReactNode;
  /** Logo or patch, top-right. */
  corner?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <>
      {back && (
        <Link href={back.href} className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3 hover:text-ink">
          ← {back.label}
        </Link>
      )}
      <header className="relative isolate mt-5 flex min-h-[460px] flex-col justify-end overflow-hidden border border-line">
        <EntityImage image={image} alt={imageAlt} aspect="" priority className="!absolute inset-0 -z-20 h-full w-full [&_img]:opacity-60" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-void via-void/80 to-void/10" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_60%_70%_at_85%_10%,rgb(124_196_255/0.12),transparent_70%)]" />
        {corner && <div className="absolute right-6 top-6">{corner}</div>}
        <div className="p-6 sm:p-10 lg:p-12">
          <p className="rise font-mono text-[10px] uppercase tracking-[0.26em] text-accent">{eyebrow}</p>
          <h1 className="rise mt-3 max-w-4xl text-[clamp(2.2rem,1.4rem+3.4vw,4.4rem)] font-light leading-[1.02] tracking-tight text-ink" style={{ ["--i" as string]: 1 }}>
            {title}
          </h1>
          {sentence && (
            <p className="rise mt-5 max-w-3xl text-lg font-light leading-relaxed text-ink-2" style={{ ["--i" as string]: 2 }}>
              {sentence}
            </p>
          )}
          {facts && facts.length > 0 && (
            <dl className="rise mt-7 flex flex-wrap gap-x-10 gap-y-4" style={{ ["--i" as string]: 3 }}>
              {facts
                .filter((f) => f.value != null && f.value !== "")
                .map((f) => (
                  <div key={f.label}>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.22em] text-ink-4">{f.label}</dt>
                    <dd className="mt-1 text-sm text-ink">{f.value}</dd>
                  </div>
                ))}
            </dl>
          )}
          {actions && (
            <div className="rise mt-7 flex flex-wrap gap-3" style={{ ["--i" as string]: 4 }}>
              {actions}
            </div>
          )}
        </div>
      </header>
    </>
  );
}

export function StatStrip({ stats }: { stats: { label: string; value: ReactNode; unit?: string; accent?: boolean }[] }) {
  const shown = stats.filter((s) => s.value != null && s.value !== "" && s.value !== "—");
  if (!shown.length) return null;
  return (
    <dl className={`mt-6 grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-3 ${shown.length >= 5 ? "lg:grid-cols-6" : "lg:grid-cols-4"}`}>
      {shown.map((s) => (
        <div key={s.label} className="bg-void px-5 py-4">
          <dt className="font-mono text-[9px] uppercase tracking-[0.22em] text-ink-4">{s.label}</dt>
          <dd className={`mt-1.5 text-3xl font-light tabular-nums ${s.accent ? "text-accent" : "text-ink"}`}>
            {s.value}
            {s.unit && <span className="ml-1 font-mono text-xs uppercase tracking-[0.12em] text-ink-3">{s.unit}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Section({ id, kicker, title, aside, children }: { id?: string; kicker: string; title: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mt-20 scroll-mt-28">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">{kicker}</p>
          <h2 className="mt-2 text-3xl font-light tracking-tight text-ink sm:text-4xl">{title}</h2>
        </div>
        {aside}
      </div>
      <div className="mt-8">{children}</div>
    </section>
  );
}

export interface LaunchItem {
  id: string;
  name: string;
  mission_name?: string | null;
  launch_time: string;
  outcome?: string | null;
  mission_patch_url?: string | null;
  image_url?: string | null;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function LaunchList({ items, empty }: { items: LaunchItem[]; empty?: string }) {
  if (!items.length) return empty ? <p className="text-sm text-ink-3">{empty}</p> : null;
  return (
    <ul className="divide-y divide-line border-y border-line">
      {items.map((l) => {
        const fail = l.outcome === "failure" || l.outcome === "partial_failure";
        const up = !l.outcome || l.outcome === "upcoming";
        const title = l.mission_name && !/^unknown/i.test(l.mission_name) ? l.mission_name : l.name.split("|").pop()?.trim() || l.name;
        const thumb = l.mission_patch_url || l.image_url;
        return (
          <li key={l.id}>
            <Link href={`/launches/${l.id}`} className="group flex items-center gap-4 py-3 transition-colors hover:bg-surface/60">
              <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden border border-line bg-surface">
                {thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumb} alt="" loading="lazy" className={`h-full w-full ${l.mission_patch_url ? "object-contain p-1" : "object-cover"}`} />
                ) : (
                  <span className="font-mono text-[10px] text-ink-4">{new Date(l.launch_time).getUTCFullYear()}</span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink transition-colors group-hover:text-accent">{title}</span>
                <span className="mt-0.5 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-4">
                  <span className={`h-1.5 w-1.5 rounded-full ${up ? "border border-ink-4" : fail ? "bg-danger" : "bg-success"}`} aria-hidden />
                  {fmtDate(l.launch_time)}
                  {fail ? " · failed" : up ? " · scheduled" : ""}
                </span>
              </span>
              <span aria-hidden className="text-ink-4 transition-transform group-hover:translate-x-1 group-hover:text-accent">
                →
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Image-led cards linking to related entities. */
export function CardGrid({ items }: { items: { href: string; title: string; caption?: string | null; image?: string | null }[] }) {
  if (!items.length) return null;
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((it) => (
        <li key={it.href}>
          <Link href={it.href} className="group block overflow-hidden border border-line bg-surface/40 transition-colors hover:border-accent/50">
            <div className="relative aspect-[4/3] overflow-hidden bg-surface">
              {it.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={it.image} alt="" loading="lazy" className="h-full w-full object-cover opacity-85 transition-[opacity,transform] duration-500 group-hover:scale-[1.04] group-hover:opacity-100" />
              ) : (
                <div className="grid h-full place-items-center bg-[radial-gradient(circle_at_50%_40%,rgb(124_196_255/0.12),transparent_70%)] font-mono text-[10px] uppercase tracking-[0.2em] text-ink-4">
                  No photo
                </div>
              )}
            </div>
            <div className="p-3">
              <p className="truncate text-sm text-ink transition-colors group-hover:text-accent">{it.title}</p>
              {it.caption && <p className="mt-0.5 truncate font-mono text-[10px] uppercase tracking-[0.12em] text-ink-4">{it.caption}</p>}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Spec rows that hide themselves when the value is unknown. */
export function SpecTable({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, v]) => v != null && v !== "" && v !== false);
  if (!shown.length) return null;
  return (
    <dl className="divide-y divide-line border-y border-line">
      {shown.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-6 py-2.5 text-sm">
          <dt className="text-ink-3">{k}</dt>
          <dd className="text-right font-mono tabular-nums text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export const num = (v: unknown, digits = 0): string | null => {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return n == null || !Number.isFinite(n) || n === 0 ? null : n.toLocaleString("en-US", { maximumFractionDigits: digits });
};
export const yearsAgo = (iso: string | null | undefined) => (iso ? new Date().getUTCFullYear() - new Date(iso).getUTCFullYear() : null);
export { fmtDate };
