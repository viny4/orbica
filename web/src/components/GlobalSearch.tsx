"use client";

// The ⌘K quick search: opens from the header button, ⌘K / Ctrl-K or "/".
// Searches rockets, satellites (name or NORAD id), agencies, launches and
// launch sites with thumbnails; arrow keys + Enter to open; Esc to close.
// With an empty box it offers recent searches and quick jumps.

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { sendEvent } from "@/hooks/useAnalytics";
import { rpcCall } from "@/lib/db";

type Kind = "rocket" | "satellite" | "agency" | "launch" | "site";
interface Result {
  kind: Kind;
  key: string;
  name: string;
  image: string | null;
  sub: string | null;
}

const HREF: Record<Kind, (k: string) => string> = {
  rocket: (k) => `/rockets/${k}`,
  satellite: (k) => `/satellites/${k}`,
  agency: (k) => `/agencies/${k}`,
  launch: (k) => `/launches/${k}`,
  site: (k) => `/launch-sites/${k}`,
};
const LABEL: Record<Kind, string> = { satellite: "Satellite", rocket: "Rocket", agency: "Agency", launch: "Launch", site: "Launch site" };
const ORDER: Kind[] = ["satellite", "rocket", "agency", "launch", "site"];
const JUMPS = [
  { label: "What's over me?", href: "/sky" },
  { label: "Live tracker", href: "/track" },
  { label: "Upcoming launches", href: "/upcoming" },
  { label: "Launch sites", href: "/launch-sites" },
  { label: "Timeline", href: "/timeline" },
];
const RECENT_KEY = "orbica.search.recent";

export default function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  // Record what people search for, once they stop typing (admin "top searches").
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const id = setTimeout(() => void sendEvent("search", { query: term.slice(0, 100) }), 1500);
    return () => clearTimeout(id);
  }, [q]);
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? "") || (e.target as HTMLElement)?.isContentEditable;
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing && !open)) {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === "Escape" && open) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    try {
      setRecent(JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"));
    } catch {
      /* ignore */
    }
    setTimeout(() => inputRef.current?.focus(), 0);
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) {
      setResults([]);
      return;
    }
    const id = ++seq.current;
    setBusy(true);
    setFailed(false);
    let timer: ReturnType<typeof setTimeout>;
    // A dropped or timed-out request must not read as "nothing matches":
    // retry once, then say the search failed.
    const attempt = (n: number) =>
      rpcCall<Result[]>("api_search_v2", { p1: t }, 0, 5_000)
        .then((r) => {
          if (id !== seq.current) return;
          setResults(r);
          setActive(0);
          setBusy(false);
        })
        .catch(() => {
          if (id !== seq.current) return;
          if (n < 1) {
            timer = setTimeout(() => attempt(n + 1), 600);
            return;
          }
          setResults([]);
          setFailed(true);
          setBusy(false);
        });
    timer = setTimeout(() => attempt(0), 180);
    return () => clearTimeout(timer);
  }, [q, retryKey]);

  const ordered = useMemo(() => ORDER.flatMap((k) => results.filter((r) => r.kind === k)), [results]);

  const go = (href: string) => {
    const t = q.trim();
    if (t.length >= 2) {
      const next = [t, ...recent.filter((r) => r.toLowerCase() !== t.toLowerCase())].slice(0, 6);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        /* storage blocked */
      }
    }
    setOpen(false);
    setQ("");
    router.push(href);
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex h-9 items-center gap-2 border border-line-strong px-2.5 font-mono text-[11px] uppercase tracking-[0.18em] text-ink-2 transition-colors hover:border-ink-3 hover:text-ink sm:px-3"
        aria-label="Search the catalogue"
        aria-haspopup="dialog"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <span className="hidden sm:inline">Search</span>
        <kbd className="hidden rounded-sm border border-line-strong px-1 text-[9px] text-ink-4 lg:inline">⌘K</kbd>
      </button>

      {open && (
        <div className="sky-panel-in fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm" onMouseDown={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search the catalogue"
            className="mx-3 mt-[10vh] max-w-2xl border border-line-strong bg-surface shadow-2xl shadow-black/70 sm:mx-auto"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-line px-4 sm:px-5">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-ink-4" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActive((a) => Math.min(ordered.length - 1, a + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActive((a) => Math.max(0, a - 1));
                  } else if (e.key === "Enter") {
                    if (ordered[active]) go(HREF[ordered[active].kind](ordered[active].key));
                    else if (q.trim().length >= 2) go(`/search?q=${encodeURIComponent(q.trim())}`);
                  }
                }}
                placeholder="Search rockets, satellites, agencies, launches…"
                role="combobox"
                aria-expanded={ordered.length > 0}
                className="min-w-0 flex-1 bg-transparent py-4 text-lg font-light outline-none placeholder:text-ink-4"
              />
              <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">{busy ? "…" : "Esc"}</span>
            </div>

            <div className="max-h-[60vh] overflow-y-auto">
              {q.trim().length < 2 ? (
                <div className="space-y-5 p-4 sm:p-5">
                  {recent.length > 0 && (
                    <div>
                      <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">Recent</p>
                      <div className="flex flex-wrap gap-2">
                        {recent.map((r) => (
                          <button key={r} type="button" onClick={() => setQ(r)} className="border border-line px-2.5 py-1 text-sm text-ink-2 hover:border-accent/60 hover:text-ink">
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div>
                    <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">Jump to</p>
                    <div className="flex flex-wrap gap-2">
                      {JUMPS.map((j) => (
                        <button key={j.href} type="button" onClick={() => go(j.href)} className="border border-line px-2.5 py-1 text-sm text-ink-3 hover:border-accent/60 hover:text-ink">
                          {j.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : ordered.length === 0 ? (
                <p className="p-5 text-sm text-ink-3">
                  {busy ? (
                    "Searching…"
                  ) : failed ? (
                    <>
                      Search didn&apos;t respond.{" "}
                      <button type="button" onClick={() => setRetryKey((k) => k + 1)} className="text-accent hover:underline">
                        Try again
                      </button>
                    </>
                  ) : (
                    `Nothing matches “${q.trim()}”.`
                  )}
                </p>
              ) : (
                <ul className="p-2">
                  {ordered.map((r, i) => (
                    <li key={`${r.kind}-${r.key}`}>
                      <button
                        type="button"
                        onClick={() => go(HREF[r.kind](r.key))}
                        onMouseEnter={() => setActive(i)}
                        className={`flex w-full items-center gap-3 px-2.5 py-2 text-left transition-colors ${i === active ? "bg-accent/10" : "hover:bg-surface-2"}`}
                      >
                        <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden border border-line bg-void">
                          {r.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={r.image} alt="" loading="lazy" className={`h-full w-full ${r.kind === "agency" || r.kind === "launch" ? "object-contain p-1" : "object-cover"}`} />
                          ) : (
                            <span className="font-mono text-[8px] uppercase text-ink-4">{LABEL[r.kind].slice(0, 3)}</span>
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={`block truncate ${i === active ? "text-accent" : "text-ink"}`}>{r.name}</span>
                          <span className="block truncate font-mono text-[10px] uppercase tracking-[0.1em] text-ink-4">
                            {LABEL[r.kind]}
                            {r.sub ? ` · ${r.sub}` : ""}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {q.trim().length >= 2 && (
              <button type="button" onClick={() => go(`/search?q=${encodeURIComponent(q.trim())}`)} className="block w-full border-t border-line px-5 py-2.5 text-left font-mono text-[10px] uppercase tracking-[0.18em] text-ink-3 hover:text-accent">
                See all results for “{q.trim()}” →
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
