// Shared by server pages and the client facade (kept out of the "use client"
// module so server components can call it).

/** Extract an 11-char video id from any common YouTube URL shape. */
export function youTubeId(url?: string | null): string | null {
  if (!url) return null;
  const m = url.match(/^.*(youtu\.be\/|v\/|u\/\w\/|embed\/|live\/|shorts\/|watch\?v=|&v=)([^#&?]*).*/);
  return m && m[2].length === 11 ? m[2] : null;
}

type Webcast = { url: string; title?: string | null; start?: string | null };

/**
 * The webcast to show for a launch, and where lift-off falls in it.
 *
 * liftoffS comes from the stream's logged start time, trusted only when that
 * start is 3–75 minutes before lift-off (official SpaceX streams are often
 * logged after it). Prefers a stream we can sync to the flight timeline, then
 * any YouTube webcast, then the launch's single video link.
 */
export function pickWebcast(
  webcasts: Webcast[] | null | undefined,
  launchTime: string | null | undefined,
  fallbackUrl?: string | null,
): { id: string; title: string | null; liftoffS: number | null } | null {
  const t0 = launchTime ? Date.parse(launchTime) : NaN;
  const yt = (webcasts ?? []).flatMap((w) => {
    const id = youTubeId(w.url);
    if (!id) return [];
    const lead = w.start && Number.isFinite(t0) ? (t0 - Date.parse(w.start)) / 1000 : NaN;
    return [{ id, title: w.title ?? null, liftoffS: lead >= 180 && lead <= 4500 ? Math.round(lead) : null }];
  });
  const best = yt.find((w) => w.liftoffS != null) ?? yt[0];
  if (best) return best;
  const id = youTubeId(fallbackUrl);
  return id ? { id, title: null, liftoffS: null } : null;
}
