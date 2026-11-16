import { rpcSafe } from "@/lib/db";

// Where a launch's facts come from and how its schedule has changed: every
// time move and status change Orbica's sync has seen (database triggers,
// 34_activity_events.sql), newest first, with the source and when it was
// last checked. Times in UTC. Server-rendered.

export interface LaunchHistoryData {
  source: string;
  source_url: string | null;
  last_synced: string | null;
  tracked_since: string | null;
  changes: { kind: string; at: string; previous_time: string | null; new_time: string | null; moved_minutes: number | null; previous_status: string | null; new_status: string | null }[];
}

const utc = (iso: string | null) =>
  iso ? `${new Date(iso).toLocaleString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} UTC` : "unknown";

export function movedText(min: number) {
  const m = Math.abs(Math.round(min));
  const dir = min > 0 ? "later" : "earlier";
  if (m >= 1440) return `${(m / 1440).toLocaleString("en-US", { maximumFractionDigits: 1 })} day${m >= 2880 ? "s" : ""} ${dir}`;
  if (m >= 60) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""} ${dir}`;
  return `${m} min ${dir}`;
}

function ago(iso: string | null) {
  if (!iso) return "unknown";
  const h = (Date.now() - Date.parse(iso)) / 3_600_000;
  return h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
}

export default async function LaunchHistory({ id, upcoming }: { id: string; upcoming: boolean }) {
  const h = await rpcSafe<LaunchHistoryData | null>("api_launch_history", { p1: id }, null, 300);
  if (!h) return null;
  const changes = h.changes.filter((c) => c.kind !== "launch.new");
  if (!upcoming && !changes.length) return null;
  const since = h.tracked_since ? new Date(h.tracked_since).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : null;

  return (
    <section aria-labelledby="schedule-history" className="mt-10 border border-line bg-surface/30 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="schedule-history" className="font-mono text-[10px] uppercase tracking-[0.24em] text-ink-3">
          Schedule history
        </h2>
        <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">
          Source:{" "}
          {h.source_url ? (
            <a href={h.source_url} target="_blank" rel="noopener noreferrer" className="text-ink-3 underline-offset-2 hover:text-accent hover:underline">
              {h.source} ↗
            </a>
          ) : (
            h.source
          )}{" "}
          · checked {ago(h.last_synced)}
        </p>
      </div>
      {changes.length ? (
        <ol className="mt-4 space-y-3">
          {changes.map((c, i) => (
            <li key={i} className="grid gap-1 border-l-2 border-accent/50 pl-3 sm:grid-cols-[9rem_1fr] sm:gap-4">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-4">{utc(c.at)}</span>
              {c.kind === "launch.time_changed" ? (
                <span className="text-sm text-ink-2">
                  Launch time moved <strong className="font-medium text-ink">{movedText(c.moved_minutes ?? 0)}</strong>: <span className="text-ink-3 line-through decoration-ink-4">{utc(c.previous_time)}</span> → <span className="text-ink">{utc(c.new_time)}</span>
                </span>
              ) : (
                <span className="text-sm text-ink-2">
                  Status changed: <span className="text-ink-3">{c.previous_status ?? "—"}</span> → <strong className="font-medium text-ink">{c.new_status}</strong>
                </span>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-sm text-ink-3">No schedule changes {since ? `since Orbica began tracking them on ${since}` : "recorded yet"}. Times follow the latest published date and can still move before launch.</p>
      )}
    </section>
  );
}
