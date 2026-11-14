import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { api } from "@/lib/api";
import { safe } from "@/components/EmptyState";
import LaunchFeed from "@/components/timeline/LaunchFeed";
import { YearStory } from "@/components/timeline/YearStory";
import { eraOf } from "@/components/timeline/eras";

export const runtime = "edge";

const FIRST_YEAR = 1957;

function parseYear(raw: string): number | null {
  if (!/^\d{4}$/.test(raw)) return null;
  const y = Number(raw);
  return y >= FIRST_YEAR && y <= new Date().getUTCFullYear() + 5 ? y : null;
}

export async function generateMetadata({ params }: { params: { year: string } }): Promise<Metadata> {
  const year = parseYear(params.year);
  if (year === null) notFound();
  const years = await safe(api.timelineYears(), []);
  const total = years.find((y) => y.launch_year === year)?.total_launches;
  return {
    title: `${year} Spaceflight Timeline — Orbica`,
    description: total
      ? `Every one of the ${total} orbital launches attempted in ${year}, with outcomes, vehicles and payloads.`
      : `Orbital launches attempted in ${year}, with outcomes, vehicles and payloads.`,
    alternates: { canonical: `https://orbica.space/timeline/${year}` },
  };
}

// A year as a story: the giant year and its era, one sentence on what kind of
// year it was, then the calendar / who flew / first flights / failures and
// the month-by-month list (YearStory). Falls back to the plain infinite list
// if the one-call year RPC is unavailable.
export default async function YearPage({ params }: { params: { year: string } }) {
  const year = parseYear(params.year);
  if (year === null) notFound();

  const story = await safe(api.yearStory(year), null);
  const first = story?.first_year ?? FIRST_YEAR;
  const last = story?.last_year ?? new Date().getUTCFullYear();
  const prev = year > first ? year - 1 : null;
  const next = year < last ? year + 1 : null;
  const era = eraOf(year);

  return (
    <div>
      <Link href="/timeline" className="font-mono text-[10px] uppercase tracking-[0.22em] text-ink-3 hover:text-ink">
        ← Timeline
      </Link>

      <header className="mt-6 flex flex-wrap items-end justify-between gap-6">
        <div>
          {era && (
            <Link href={`/timeline#d${Math.floor(year / 10) * 10}`} className="eyebrow hover:underline">
              {Math.floor(year / 10) * 10}s · {era.title}
            </Link>
          )}
          <h1 className="mt-2 font-mono text-[clamp(4.5rem,3rem+9vw,10rem)] font-extralight leading-[0.9] tracking-tighter text-ink">{year}</h1>
        </div>
        <nav aria-label="Other years" className="flex gap-2">
          {prev && (
            <Link href={`/timeline/${prev}`} className="btn btn-secondary" aria-label={`Previous year, ${prev}`}>
              ← {prev}
            </Link>
          )}
          {next && (
            <Link href={`/timeline/${next}`} className="btn btn-secondary" aria-label={`Next year, ${next}`}>
              {next} →
            </Link>
          )}
        </nav>
      </header>

      {story && story.launches.length > 0 ? (
        <YearStory key={year} story={story} />
      ) : (
        <div className="mt-10">
          {/* Keyed so prev/next navigation starts a fresh feed. */}
          <LaunchFeed key={year} year={year} />
        </div>
      )}
    </div>
  );
}
