"use client";

// Anything on the intel pages that depends on "now". The pages are cached, so a
// server-rendered "3h ago" would freeze; these render after hydration on the
// shared page clock, beside an absolute time that the server already printed.

import { useNow } from "@/hooks/useNow";
import { StatusDot } from "@/components/ui";
import { ageText, fmtUtc, fmtUtcDay, relative, STALE_AFTER_MS } from "@/lib/intel";

/** " · in 2h" / " · 6d ago"; nothing until hydrated. */
export function RelTime({ iso, prefix = " · ", className = "" }: { iso: string; prefix?: string; className?: string }) {
  const now = useNow();
  if (!now || Number.isNaN(Date.parse(iso))) return null;
  return (
    <span className={className}>
      {prefix}
      {relative(iso, now)}
    </span>
  );
}

/** "Snapshot Oct 25, 11:04 UTC · 6d ago" with a dot that turns amber once it's stale. */
export function SnapshotBadge({ iso }: { iso: string | null }) {
  const now = useNow();
  if (!iso) {
    return (
      <span className="inline-flex items-center gap-2.5">
        <StatusDot tone="warning" />
        No snapshot computed yet
      </span>
    );
  }
  const stale = now > 0 && now - Date.parse(iso) > STALE_AFTER_MS;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <StatusDot tone={!now ? "accent" : stale ? "warning" : "success"} pulse={now > 0 && !stale} />
      <span>
        Snapshot {fmtUtc(iso)}
        <RelTime iso={iso} />
      </span>
    </span>
  );
}

/** Says so plainly when the figures are old enough to mislead. */
export function StaleNote({ iso, topic = "all" }: { iso: string | null; topic?: "all" | "conjunctions" | "reentry" }) {
  const now = useNow();
  if (!iso || !now) return null;
  const age = now - Date.parse(iso);
  if (age < 24 * 3_600_000) return null;
  const day = fmtUtcDay(iso);
  const consequence = {
    all: `The close passes below have already happened, and reentry dates are counted from ${day}.`,
    conjunctions: "The close passes below have already happened.",
    reentry: `Reentry dates are counted from ${day}, so some of these objects may already be down.`,
  }[topic];
  return (
    <p role="note" className="mb-10 max-w-3xl border-l-2 border-warning/70 bg-warning/[0.04] px-4 py-3 text-sm leading-relaxed text-ink-2">
      <span className="text-ink">Heads-up: this snapshot is {ageText(age)} old</span> and newer figures haven&apos;t
      arrived yet. {consequence}
    </p>
  );
}
