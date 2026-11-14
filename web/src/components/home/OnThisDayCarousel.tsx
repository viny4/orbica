"use client";

// "On this day": one launch at a time instead of a list. Swipe (or use the
// arrows / dots), and it moves on by itself every few seconds unless you're
// reading it.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { HomeBriefing } from "@/lib/api";

type Day = HomeBriefing["on_this_day"][number];
const ADVANCE_MS = 8_000;

export function OnThisDayCarousel({ items, className = "shell py-16 sm:py-20" }: { items: Day[]; className?: string }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const startX = useRef<number | null>(null);
  const swiped = useRef(false);
  const n = items.length;
  const go = (d: number) => setI((v) => (v + d + n) % n);

  useEffect(() => {
    if (paused || n < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setI((v) => (v + 1) % n), ADVANCE_MS);
    return () => clearInterval(id);
  }, [paused, n]);

  if (!n) return null;
  const d = items[i];
  const thisYear = new Date().getUTCFullYear();
  const day = new Date(d.launch_time).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  const ago = thisYear - d.launch_year;
  const ok = d.outcome === "success";

  return (
    <section className={className} aria-labelledby="otd-title" aria-roledescription="carousel">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">On this day · {day}</p>
          <h2 id="otd-title" className="sr-only">On this day in spaceflight</h2>
        </div>
        {n > 1 && (
          <div className="flex gap-2">
            <button type="button" onClick={() => go(-1)} className="btn btn-secondary !px-3" aria-label="Previous launch">←</button>
            <button type="button" onClick={() => go(1)} className="btn btn-secondary !px-3" aria-label="Next launch">→</button>
          </div>
        )}
      </div>

      <div
        className="relative mt-6 touch-pan-y select-none"
        onPointerEnter={() => setPaused(true)}
        onPointerLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
        onPointerDown={(e) => (startX.current = e.clientX)}
        onPointerUp={(e) => {
          if (startX.current == null) return;
          const dx = e.clientX - startX.current;
          startX.current = null;
          swiped.current = Math.abs(dx) > 50;
          if (swiped.current) go(dx < 0 ? 1 : -1);
        }}
        onClickCapture={(e) => {
          // a mouse swipe ends in a click on the card; don't follow it
          if (swiped.current) e.preventDefault();
          swiped.current = false;
        }}
      >
        <Link
          key={d.id}
          href={`/launches/${d.id}`}
          draggable={false}
          className="rise group grid gap-6 border border-line bg-surface/50 p-6 transition-colors hover:border-accent/50 sm:grid-cols-[auto_1fr] sm:p-10"
          style={{ ["--i" as string]: 0 }}
          aria-live="polite"
        >
          <div className="flex items-center gap-5 sm:flex-col sm:items-start">
            <span className="font-mono text-6xl font-light leading-none text-accent sm:text-7xl">{d.launch_year}</span>
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-ink-4">{ago === 1 ? "1 year ago" : `${ago} years ago`}</span>
          </div>
          <div className="min-w-0">
            <div className="flex items-start gap-4">
              <h3 className="flex-1 text-2xl font-light leading-snug text-ink sm:text-3xl">{d.mission_name || d.name}</h3>
              {d.mission_patch_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={d.mission_patch_url} alt="" loading="lazy" draggable={false} className="h-14 w-14 shrink-0 object-contain" />
              )}
            </div>
            <p className="mt-2 text-sm text-ink-3">
              {[d.rocket_name, d.agency_name].filter(Boolean).join(" · ")}
              <span className={`ml-3 font-mono text-[11px] uppercase tracking-[0.15em] ${ok ? "text-success" : "text-danger"}`}>{ok ? "Success" : d.outcome}</span>
            </p>
            {d.mission_description && <p className="mt-4 max-w-3xl leading-relaxed text-ink-2">{d.mission_description}{d.mission_description.length >= 260 ? "…" : ""}</p>}
            <span aria-hidden className="mt-5 inline-block font-mono text-[11px] uppercase tracking-[0.2em] text-ink-4 group-hover:text-ink-2">Read the story →</span>
          </div>
        </Link>
      </div>

      {n > 1 && (
        <div className="mt-5 flex justify-center gap-2" role="tablist" aria-label="Choose a launch">
          {items.map((x, k) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={k === i}
              aria-label={`${x.launch_year}: ${x.mission_name || x.name}`}
              onClick={() => setI(k)}
              className={`h-1.5 rounded-full transition-all ${k === i ? "w-6 bg-accent" : "w-1.5 bg-ink-4/50 hover:bg-ink-3"}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}
