"use client";

// A launch webcast beside its flight timeline. When we know where lift-off
// falls in the video (liftoffS), every event is a jump point — click "MECO"
// and the video goes there — and the event on screen lights up as it plays.
// Without that offset the timeline is shown for reading only.
//
// The YouTube embed is driven over its postMessage API (no extra script):
// "listening" makes the player report its current time, "command" seeks,
// plays and pauses. With `autoplay`, it starts muted once scrolled near and
// pauses when scrolled away; otherwise it waits for a click.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInView } from "@/components/three/useInView";

export type PlayerEvent = { t: number; abbrev: string; description?: string | null };

const YT_ORIGIN = "https://www.youtube-nocookie.com";
const PREROLL_S = 15;

export function tClock(t: number): string {
  const a = Math.abs(Math.round(t));
  const h = Math.floor(a / 3600);
  const m = Math.floor((a % 3600) / 60);
  const s = a % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return `T${t < 0 ? "−" : "+"}${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

export function LaunchPlayer({
  videoId,
  title,
  liftoffS,
  events: allEvents,
  autoplay = false,
}: {
  videoId: string;
  title: string;
  liftoffS: number | null;
  events: PlayerEvent[];
  autoplay?: boolean;
}) {
  const synced = liftoffS != null;
  const liftoff = liftoffS ?? 0;
  const events = useMemo(() => (synced ? allEvents.filter((e) => liftoff + e.t >= 0) : allEvents), [allEvents, synced, liftoff]);

  const { ref, inView, armed } = useInView<HTMLDivElement>("300px");
  const [play, setPlay] = useState(false); // iframe mounted
  const [muted, setMuted] = useState(autoplay);
  const [missionT, setMissionT] = useState<number | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const pending = useRef<number | null>(null); // a jump asked for before the player existed

  const send = useCallback((func: string, args: unknown[] = []) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), YT_ORIGIN);
  }, []);

  useEffect(() => {
    if (autoplay && armed && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlay(true);
  }, [autoplay, armed]);

  // Autoplaying players pause when scrolled away and resume when back.
  useEffect(() => {
    if (play && autoplay) send(inView ? "playVideo" : "pauseVideo");
  }, [inView, play, autoplay, send]);

  // The player's clock → mission time.
  useEffect(() => {
    if (!play || !synced) return;
    const onMsg = (e: MessageEvent) => {
      if (!/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin) || typeof e.data !== "string") return;
      try {
        const ct = JSON.parse(e.data)?.info?.currentTime;
        if (typeof ct === "number") setMissionT(ct - liftoff);
      } catch {
        /* not ours */
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [play, synced, liftoff]);

  const seek = (t: number) => {
    send("seekTo", [Math.max(0, liftoff + t - 3), true]);
    send("playVideo");
  };
  const onLoad = () => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: "orbica", channel: "widget" }), YT_ORIGIN);
    const t = pending.current;
    pending.current = null;
    if (t != null) setTimeout(() => seek(t), 900); // let the player boot
  };
  const jump = (t: number) => {
    if (play) return seek(t);
    pending.current = t;
    setMuted(false); // a click is consent to sound
    setPlay(true);
  };
  const start = () => {
    setMuted(false);
    setPlay(true);
  };

  const active = missionT == null ? -1 : events.reduce((k, e, i) => (e.t <= missionT ? i : k), -1);

  // Keep the current event visible in the list without scrolling the page.
  useEffect(() => {
    const ol = list.current;
    const li = ol?.children[active] as HTMLElement | undefined;
    if (!ol || !li) return;
    const top = li.offsetTop - ol.offsetTop;
    if (top < ol.scrollTop || top + li.offsetHeight > ol.scrollTop + ol.clientHeight) {
      ol.scrollTo({ top: top - ol.clientHeight / 3, behavior: "smooth" });
    }
  }, [active]);

  const startAt = synced ? Math.max(0, liftoff - PREROLL_S) : 0;
  const src = `${YT_ORIGIN}/embed/${videoId}?autoplay=1&mute=${muted ? 1 : 0}&start=${startAt}&enablejsapi=1&playsinline=1&rel=0&modestbranding=1`;
  const now = active >= 0 ? events[active] : null;
  const withList = events.length > 0;

  return (
    <div ref={ref} className={`grid gap-4 ${withList ? "lg:grid-cols-[minmax(0,1fr)_20rem]" : ""}`}>
      <div className="relative aspect-video overflow-hidden border border-line bg-black">
        {play ? (
          <iframe
            ref={frame}
            src={src}
            title={title}
            onLoad={onLoad}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            className="absolute inset-0 h-full w-full"
          />
        ) : (
          <button type="button" onClick={start} className="group absolute inset-0" aria-label={`Play: ${title}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`} alt="" loading="lazy" className="h-full w-full object-cover opacity-70 transition-opacity group-hover:opacity-90" />
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid h-16 w-16 place-items-center rounded-full bg-accent text-2xl text-void shadow-lg transition-transform group-hover:scale-110">▶</span>
            </span>
            {synced && (
              <span className="absolute bottom-3 left-3 font-mono text-[10px] uppercase tracking-[0.2em] text-white/80">Starts at lift-off</span>
            )}
          </button>
        )}
      </div>

      {withList && (
        <div className="flex flex-col border border-line bg-surface/50 lg:h-0 lg:min-h-full">
          <div className="border-b border-line p-4" aria-live="off">
            {synced ? (
              <>
                <p className="font-mono text-2xl tabular-nums text-ink">{missionT == null ? "T+0:00" : tClock(missionT)}</p>
                <p className="mt-1 min-h-[2.5rem] text-sm leading-snug text-ink-3">
                  {now ? <><span className="text-accent">{now.abbrev}</span>{now.description ? ` — ${now.description}` : ""}</> : "Tap any moment to jump to it"}
                </p>
              </>
            ) : (
              <p className="text-sm leading-snug text-ink-3">The flight, event by event</p>
            )}
          </div>
          <ol ref={list} className="relative min-h-0 flex-1 overflow-y-auto p-2 max-lg:max-h-64">
            {events.map((e, i) => {
              const row = (
                <>
                  <span className={`w-[7ch] shrink-0 text-right font-mono text-[11px] tabular-nums ${i === active ? "text-accent" : "text-ink-4"}`}>
                    {tClock(e.t).replace(/^T/, "")}
                  </span>
                  <span className="truncate">{e.abbrev}</span>
                </>
              );
              const cls = `flex w-full items-baseline gap-3 px-2 py-1.5 text-left text-sm ${
                i === active ? "bg-accent/10 text-ink" : i < active ? "text-ink-3" : "text-ink-2"
              }`;
              return (
                <li key={`${e.t}-${i}`}>
                  {synced ? (
                    <button type="button" onClick={() => jump(e.t)} className={`${cls} transition-colors hover:bg-surface-2`} title={e.description ?? undefined}>
                      {row}
                    </button>
                  ) : (
                    <div className={cls} title={e.description ?? undefined}>{row}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}
