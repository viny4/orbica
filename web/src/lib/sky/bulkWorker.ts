/// <reference lib="webworker" />
// Every catalogued object above an observer's horizon, off the main thread.
// "init" sends the TLEs once; each "tick" returns the objects up now (t0) and
// the same objects one step ahead (t1, slightly below the horizon included)
// so the map can glide them smoothly between ticks.

import { twoline2satrec, type SatRec } from "satellite.js";
import { aboveHorizon } from "./bulk";

let entries: { norad: number; rec: SatRec }[] = [];

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.type === "init") {
    entries = [];
    for (const [norad, l1, l2] of m.tles as [number, string, string][]) {
      try {
        const rec = twoline2satrec(l1, l2);
        if (!rec.error) entries.push({ norad, rec });
      } catch {
        /* skip unparseable element sets */
      }
    }
    (self as unknown as Worker).postMessage({ type: "ready", n: entries.length });
  } else if (m.type === "tick") {
    const now = aboveHorizon(entries, m.obs, m.t0, 0);
    const next = m.t1 !== m.t0 ? aboveHorizon(entries, m.obs, m.t1, -2) : null;
    (self as unknown as Worker).postMessage({ type: "tick", t0: m.t0, t1: m.t1, now, next });
  }
};
