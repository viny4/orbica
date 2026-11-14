"use client";

// Provenance readouts for HUD screens: a UTC clock (plus the replayed scene
// time when it differs), where the orbit data came from and how old it is,
// and the Sun's sub-solar point with Greenwich sidereal time. Everything a
// viewer needs to judge how current the picture is.

import { useEffect, useState } from "react";
import { gstime } from "satellite.js";
import { rpcEnabled, rpcFetch } from "@/lib/rpc";
import { subSolarPoint } from "@/lib/sky/sun";

type SyncStatus = {
  tle_fetched_at: string | null;
  tracked_objects: number | null;
  last_success_at: string | null;
};

// null until mounted: time-based text must not render on the server, or the
// browser's first paint disagrees with the server HTML (hydration error).
function useTick(ms: number): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const pad = (n: number) => String(n).padStart(2, "0");
const utcStamp = (t: number) => {
  const d = new Date(t);
  return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` };
};

function ago(iso: string | null, now: number): string {
  if (!iso) return "—";
  const h = (now - Date.parse(iso)) / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min ago`;
  if (h < 48) return `${Math.round(h)} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

function fmtLat(v: number) {
  return `${Math.abs(v).toFixed(1)}°${v >= 0 ? "N" : "S"}`;
}
function fmtLng(v: number) {
  return `${Math.abs(v).toFixed(1).padStart(5, "0")}°${v >= 0 ? "E" : "W"}`;
}

/** Top-right clock. Shows the replayed moment too, in the viewer's time zone. */
export function HudClock({ sceneTime }: { sceneTime?: number | null }) {
  const now = useTick(1000);
  if (now == null) return <div className="h-8" />;
  const u = utcStamp(now);
  const showScene = sceneTime != null && Math.abs(sceneTime - now) > 60_000;
  return (
    <div className="text-right font-mono text-[11px] tracking-[0.18em] text-ink-3" aria-label="Current time">
      <div>
        {u.date} <span className="text-ink">{u.time}</span> UTC
      </div>
      {showScene && (
        <div className="mt-1">
          SCENE{" "}
          <span className="text-accent">
            {new Date(sceneTime!).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        </div>
      )}
    </div>
  );
}

/** Bottom bar: data source + age on the left, Sun position + GMST on the right. */
export function HudProvenance() {
  const now = useTick(1000);
  const [status, setStatus] = useState<SyncStatus | null>(null);

  useEffect(() => {
    if (!rpcEnabled()) return;
    let alive = true;
    rpcFetch("/sync-status", { timeoutMs: 6000 })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && j && setStatus(j))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (now == null) return <div className="h-8" />;
  const sun = subSolarPoint(new Date(now));
  const gmstH = ((gstime(new Date(now)) * 12) / Math.PI + 24) % 24;
  const gmst = `${pad(Math.floor(gmstH))}:${pad(Math.floor((gmstH * 60) % 60))}:${pad(Math.floor((gmstH * 3600) % 60))}`;
  const fetched = status?.tle_fetched_at ? utcStamp(Date.parse(status.tle_fetched_at)) : null;

  return (
    <div className="flex items-end justify-between gap-6 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-4 sm:text-[11px]">
      <div>
        <div>
          <span className="text-ink">{status?.tracked_objects ? status.tracked_objects.toLocaleString() : "—"} objects</span>
          <span className="mx-2">·</span>CelesTrak GP
        </div>
        <div className="mt-1">
          Orbits fetched {fetched ? `${fetched.date} ${fetched.time.slice(0, 5)}Z` : "—"}
          <span className="mx-2">·</span>
          {ago(status?.tle_fetched_at ?? null, now)}
        </div>
      </div>
      <div className="hidden text-right sm:block">
        <div>
          <span className="text-ink">Sun {fmtLat(sun.lat)} {fmtLng(sun.lng)}</span>
        </div>
        <div className="mt-1">
          Sub-solar point<span className="mx-2">·</span>GMST {gmst}
        </div>
      </div>
    </div>
  );
}
