/// <reference lib="webworker" />
// Pass prediction off the main thread. Load from a client component with:
//   new Worker(new URL("./passWorker.ts", import.meta.url), { type: "module" })

import { predictPasses, satrec, STD_MAG } from "./observe";
import type { Pass, WorkerRequest, WorkerResponse } from "./types";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const id = req?.id ?? -1;
  try {
    const t0 = performance.now();
    const passes: Pass[] = [];
    for (const sat of req.sats) {
      try {
        const rec = satrec(sat.l1, sat.l2);
        if (!rec) continue;
        const stdMag = sat.stdMag ?? STD_MAG[sat.norad] ?? null;
        passes.push(...predictPasses(rec, sat.norad, req.observer, req.from, req.to, { stdMag }));
      } catch {
        // One bad element set must not sink the rest.
      }
    }
    passes.sort((a, b) => a.max.t - b.max.t);
    const res: WorkerResponse = { id, passes, ms: Math.round(performance.now() - t0) };
    ctx.postMessage(res);
  } catch (err) {
    const res: WorkerResponse = { id, error: err instanceof Error ? err.message : String(err) };
    ctx.postMessage(res);
  }
};

export {};
