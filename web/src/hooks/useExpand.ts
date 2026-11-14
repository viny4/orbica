"use client";

// Grow an element smoothly out of its slot to fill the page below the site
// header (not the browser's full-screen mode), and shrink it back on close.
// The slot keeps its height while expanded so the page doesn't jump. Esc
// closes (unless something on top already handled Esc: preventDefault).
//
// Usage:
//   const x = useExpand();
//   <div ref={x.slot} style={x.slotStyle}>
//     <div className={x.expanded ? "fixed z-[60] …" : "relative …"} style={x.frameStyle}>…</div>
//   </div>

import { useEffect, useRef, useState, type CSSProperties } from "react";

type Rect = { top: number; left: number; width: number; height: number };
type Phase = "closed" | "opening" | "open" | "closing";

export function useExpand(ms = 520) {
  const slot = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("closed");
  const [frame, setFrame] = useState<Rect | null>(null);
  const [slotHeight, setSlotHeight] = useState<number | null>(null);
  const expanded = phase !== "closed";

  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const slotRect = (): Rect => {
    const r = slot.current!.getBoundingClientRect();
    return { top: r.top, left: r.left, width: r.width, height: r.height };
  };
  const pageRect = (): Rect => {
    const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 64;
    const top = Math.max(0, Math.round(header));
    return { top, left: 0, width: window.innerWidth, height: window.innerHeight - top };
  };

  const open = () => {
    if (phase !== "closed" || !slot.current) return;
    const from = slotRect();
    setSlotHeight(from.height);
    setFrame(from);
    setPhase("opening");
    // Two frames: mount at the slot's size first, then animate to the page.
    requestAnimationFrame(() => requestAnimationFrame(() => setFrame(pageRect())));
    setTimeout(() => setPhase("open"), reduced() ? 0 : ms);
  };
  const close = () => {
    if (phase !== "open" || !slot.current) return;
    setFrame(slotRect());
    setPhase("closing");
    setTimeout(
      () => {
        setPhase("closed");
        setFrame(null);
        setSlotHeight(null);
      },
      reduced() ? 0 : ms,
    );
  };

  useEffect(() => {
    if (phase !== "open") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) close();
    };
    const onResize = () => setFrame(pageRect());
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      document.body.style.overflow = prevOverflow;
    };
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const ease = "var(--ease-out-expo)";
  const frameStyle: CSSProperties | undefined =
    expanded && frame
      ? { ...frame, transition: `top ${ms}ms ${ease}, left ${ms}ms ${ease}, width ${ms}ms ${ease}, height ${ms}ms ${ease}` }
      : undefined;
  const slotStyle: CSSProperties | undefined = slotHeight != null ? { height: slotHeight } : undefined;

  return { slot, phase, expanded, isOpen: phase === "open", open, close, frameStyle, slotStyle };
}
