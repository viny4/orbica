"use client";

import { useEffect, useState } from "react";
import { StatusDot } from "@/components/ui";
import { KpMeter, WindMeter } from "@/components/intel/Meters";
import { fmtUtc, kpLevel, sunToEarthDays, windLevel, type Tone } from "@/lib/intel";

// The space-weather tiles on /intel, live: the page renders our last synced
// reading, then the browser polls NOAA SWPC (CORS-open) every minute and
// swaps in the newest Kp and solar-wind speed. If NOAA can't be reached the
// synced reading simply stays.

const KP_URL = "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json";
const WIND_URL = "https://services.swpc.noaa.gov/products/summary/solar-wind-speed.json";
const POLL_MS = 60_000;

const DOT_TONE: Record<Tone, "success" | "warning" | "danger" | undefined> = {
  success: "success",
  warning: "warning",
  danger: "danger",
  muted: undefined,
};
const label = "font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4";

type Row = Record<string, unknown> | unknown[];

/** SWPC returns either a list of dicts or a header row + rows; take the last value. */
function last(data: unknown, key: string, idx: number): { value: number | null; time: string | null } {
  if (!Array.isArray(data) || !data.length) return { value: null, time: null };
  const row = data[data.length - 1] as Row;
  const v = Array.isArray(row) ? row[idx] : row[key];
  const t = Array.isArray(row) ? row[0] : row.time_tag;
  const n = Number(v);
  return { value: Number.isFinite(n) ? n : null, time: typeof t === "string" ? t : null };
}

const asUtc = (t: string | null) => (t ? (t.endsWith("Z") || t.includes("+") ? t : `${t.replace(" ", "T")}Z`) : null);

export function Reading({ label: name, value, unit, tone, state }: { label: string; value: string; unit: string; tone: Tone; state: string }) {
  const dot = DOT_TONE[tone];
  return (
    <div>
      <div className={label}>{name}</div>
      <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <span className="text-5xl font-light">{value}</span>
        <span className="text-ink-3">{unit}</span>
        <span className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-ink-2 sm:ml-2">
          {dot && <StatusDot tone={dot} />}
          {state}
        </span>
      </div>
    </div>
  );
}

export function LiveSpaceWeather({ kp: kp0, wind: wind0, capturedAt }: { kp: number; wind: number | null; capturedAt: string | null }) {
  const [kp, setKp] = useState(kp0);
  const [wind, setWind] = useState(wind0);
  const [at, setAt] = useState<string | null>(capturedAt);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const [k, w] = await Promise.all([
          fetch(KP_URL, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
          fetch(WIND_URL, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ]);
        if (!alive) return;
        const kr = last(k, "Kp", 1);
        const wr = last(w, "proton_speed", 0);
        if (kr.value != null) setKp(kr.value);
        if (wr.value != null) setWind(wr.value);
        if (kr.value != null || wr.value != null) {
          setLive(true);
          setAt(asUtc(wr.time) ?? asUtc(kr.time) ?? new Date().toISOString());
        }
      } catch {
        /* keep the synced reading */
      }
    }
    poll();
    const id = setInterval(() => document.visibilityState === "visible" && poll(), POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const kpl = kpLevel(kp);
  const wl = wind != null ? windLevel(wind) : null;

  return (
    <>
      <div className="tile-grid lg:grid-cols-2">
        <div className="tile p-6 sm:p-8">
          <Reading
            label="Geomagnetic activity · Kp index"
            value={kp.toFixed(1)}
            unit="of 9"
            tone={kpl.tone}
            state={kpl.scale ? `${kpl.label} · ${kpl.scale}` : kpl.label}
          />
          <div className="mt-7">
            <KpMeter kp={kp} />
          </div>
          <p className="mt-6 text-sm leading-relaxed text-ink-2">{kpl.meaning}</p>
        </div>
        <div className="tile p-6 sm:p-8">
          {wind != null && wl ? (
            <>
              <Reading label="Solar wind speed" value={Math.round(wind).toLocaleString("en-US")} unit="km/s" tone={wl.tone} state={wl.label} />
              <div className="mt-7">
                <WindMeter kms={wind} />
              </div>
              <p className="mt-6 text-sm leading-relaxed text-ink-2">
                {wl.meaning} At this speed it takes about {sunToEarthDays(wind).toFixed(1)} days to cover the 150 million km from the
                Sun to Earth.
              </p>
            </>
          ) : (
            <p className="text-sm text-ink-3">No solar-wind reading came in with this snapshot.</p>
          )}
        </div>
      </div>
      <p className="mt-3 flex items-center gap-2 font-mono text-[11px] text-ink-4">
        {live && <StatusDot tone="success" />}
        NOAA Space Weather Prediction Center · {live ? "live, updated every minute" : "read"} {fmtUtc(at)}
      </p>
    </>
  );
}
