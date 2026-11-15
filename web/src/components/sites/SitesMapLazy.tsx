"use client";
// The sites globe loads after the page is interactive (keeps MapLibre off the critical path).
import { lazyClient } from "@/lib/lazyClient";
import type { SiteDot } from "./SitesMap";

const SitesMapLazy = lazyClient<{ sites: SiteDot[] }>(
  () => import("./SitesMap"),
  () => <div className="h-[520px] animate-pulse border border-line bg-surface/40 max-sm:h-[380px]" />,
);
export default SitesMapLazy;
