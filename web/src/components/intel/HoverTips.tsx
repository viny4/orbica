"use client";

import { useRef, useState } from "react";

// One readout for a whole chart. The marks stay server-rendered and carry their
// text in data-tip (what it is) and data-tip-sub (its values); this wrapper
// finds the mark under the pointer or keyboard focus and places a single
// tooltip over it, kept inside the chart's box. Tooltips only enhance: a chart
// with a `label` is announced as one image with that summary, and every chart
// sits beside a list carrying the same values (and links).

const TIP_W = 240;

interface Tip {
  title: string;
  sub: string;
  left: number;
  top: number;
  below: boolean;
}

export function HoverTips({ children, className = "", label }: { children: React.ReactNode; className?: string; label?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);

  function show(target: EventTarget) {
    const root = box.current;
    const mark = target instanceof Element ? target.closest<HTMLElement>("[data-tip]") : null;
    if (!root || !mark || !root.contains(mark)) return setTip(null);
    const m = mark.getBoundingClientRect();
    const b = root.getBoundingClientRect();
    const half = Math.min(TIP_W, b.width) / 2;
    // Flip below the mark when there's no room above it.
    const below = m.top - b.top < 72;
    setTip({
      title: mark.dataset.tip ?? "",
      sub: mark.dataset.tipSub ?? "",
      left: Math.min(Math.max(m.left + m.width / 2 - b.left, half), b.width - half),
      top: below ? m.bottom - b.top + 8 : m.top - b.top - 8,
      below,
    });
  }

  return (
    <div
      ref={box}
      className={`relative ${className}`}
      role={label ? "img" : undefined}
      aria-label={label}
      onPointerOver={(e) => show(e.target)}
      onPointerLeave={() => setTip(null)}
      onFocus={(e) => show(e.target)}
      onBlur={() => setTip(null)}
    >
      {children}
      {tip && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-20 border border-line-strong bg-surface-2/95 px-3 py-2 shadow-xl shadow-black/40 backdrop-blur-sm"
          style={{
            left: tip.left,
            top: tip.top,
            width: TIP_W,
            maxWidth: "100%",
            transform: `translate(-50%, ${tip.below ? "0" : "-100%"})`,
          }}
        >
          <div className="text-[13px] leading-snug text-ink">{tip.title}</div>
          {tip.sub && <div className="mt-0.5 font-mono text-[11px] leading-relaxed text-ink-3">{tip.sub}</div>}
        </div>
      )}
    </div>
  );
}
