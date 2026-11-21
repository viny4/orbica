"use client";

// Search across the whole catalogue: rockets, satellites (by name or NORAD
// id), agencies, launches and launch sites, grouped by kind with real
// thumbnails. Debounced as you type, keyboard navigable (↑ ↓ Enter), the
// query kept in the URL, and recent searches remembered on this device.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { sendEvent } from "@/hooks/useAnalytics";
import { rpcCall } from "@/lib/db";

export interface SearchResult {
  kind: "rocket" | "satellite" | "agency" | "launch" | "site";
  key: string;
  name: string;
  image: string | null;
  sub: string | null;
}

const GROUPS: { kind: SearchResult["kind"]; label: string; href: (k: string) => string }[] = [
  { kind: "satellite", label: "Satellites", href: (k) => `/satellites/${k}` },
  { kind: "rocket", label: "Rockets", href: (k) => `/rockets/${k}` },
  { kind: "agency", label: "Agencies", href: (k) => `/agencies/${k}` },
  { kind: "launch", label: "Launches", href: (k) => `/launches/${k}` },
  { kind: "site", label: "Launch sites", href: (k) => `/launch-sites/${k}` },
];
const RECENT_KEY = "orbica.search.recent";
const SUGGEST = ["ISS", "Hubble", "Starlink", "Falcon 9", "SpaceX", "ISRO", "Baikonur", "James Webb"];

export default function SearchClient({ initialQuery, initialResults }: { initialQuery: string; initialResults: SearchResult[] }) {
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  // Record what people search for, once they stop typing (admin "top searches").
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const id = setTimeout(() => void sendEvent("search", { query: term.slice(0, 100) }), 1500);
    return () => clearTimeout(id);
  }, [q]);
  const [results, setResults] = useState<SearchResult[]>(initialResults);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    try {
      setRecent(JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"));
    } catch {
      /* ignore */
    }
    input.current?.focus();
  }, []);

  useEffect(() => {
    const t = q.trim();
    const url = t ? `/search?q=${encodeURIComponent(t)}` : "/search";
    window.history.replaceState(null, "", url);
    if (t.length < 2) {
      setResults([]);
      return;
    }
    const id = ++seq.current;
    setBusy(true);
    const timer = setTimeout(() => {
      rpcCall<SearchResult[]>("api_search_v2", { p1: t }, 0)
        .then((r) => id === seq.current && (setResults(r), setActive(0)))
        .catch(() => id === seq.current && setResults([]))
        .finally(() => id === seq.current && setBusy(false));
    }, 220);
    return () => clearTimeout(timer);
  }, [q]);

  // flat list in display order, for keyboard navigation
  const ordered = useMemo(() => GROUPS.flatMap((g) => results.filter((r) => r.kind === g.kind).map((r) => ({ ...r, href: g.href(r.key) }))), [results]);

  const remember = (term: string) => {
    const next = [term, ...recent.filter((r) => r.toLowerCase() !== term.toLowerCase())].slice(0, 8);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* storage blocked */
    }
  };
  const open = (href: string) => {
    if (q.trim().length >= 2) remember(q.trim());
    router.push(href);
  };

  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">Search the catalogue</p>
      <h1 className="mt-3 text-[clamp(2rem,1.2rem+2.4vw,3.2rem)] font-light leading-tight tracking-tight">Find any rocket, satellite, agency, launch or launch site.</h1>

      <div className="relative mt-8">
        <span aria-hidden className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-4">⌕</span>
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(ordered.length - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter" && ordered[active]) {
              open(ordered[active].href);
            }
          }}
          placeholder="Try “Hubble”, “Falcon 9”, “25544” or “Sriharikota”"
          aria-label="Search the catalogue"
          className="w-full border border-line-strong bg-surface/50 py-4 pl-11 pr-24 text-lg text-ink outline-none transition-colors placeholder:text-ink-4 focus:border-accent/70"
        />
        <span className="absolute right-4 top-1/2 -translate-y-1/2 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-4">{busy ? "Searching…" : q.trim().length >= 2 ? `${results.length} found` : ""}</span>
      </div>

      {q.trim().length < 2 && (
        <div className="mt-8 space-y-6">
          {recent.length > 0 && (
            <div>
              <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">Recent</p>
              <div className="flex flex-wrap gap-2">
                {recent.map((r) => (
                  <button key={r} type="button" onClick={() => setQ(r)} className="border border-line px-3 py-1.5 text-sm text-ink-2 hover:border-accent/60 hover:text-ink">
                    {r}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div>
            <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">Try</p>
            <div className="flex flex-wrap gap-2">
              {SUGGEST.map((s) => (
                <button key={s} type="button" onClick={() => setQ(s)} className="border border-line px-3 py-1.5 text-sm text-ink-3 hover:border-accent/60 hover:text-ink">
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {q.trim().length >= 2 && !busy && results.length === 0 && <p className="mt-10 text-ink-3">Nothing matches “{q.trim()}”. Try a shorter name or a NORAD number.</p>}

      <div className="mt-8 space-y-10">
        {GROUPS.map((g) => {
          const rows = ordered.filter((r) => r.kind === g.kind);
          if (!rows.length) return null;
          return (
            <section key={g.kind} aria-label={g.label}>
              <h2 className="mb-3 font-mono text-[10px] uppercase tracking-[0.24em] text-ink-3">
                {g.label} <span className="text-ink-4">· {rows.length}</span>
              </h2>
              <ul className="grid gap-2 sm:grid-cols-2">
                {rows.map((r) => {
                  const i = ordered.indexOf(r);
                  return (
                    <li key={`${r.kind}-${r.key}`}>
                      <Link
                        href={r.href}
                        onClick={() => q.trim().length >= 2 && remember(q.trim())}
                        onMouseEnter={() => setActive(i)}
                        className={`group flex items-center gap-3 border p-2.5 transition-colors ${i === active ? "border-accent/60 bg-accent/[0.06]" : "border-line bg-surface/30 hover:border-accent/40"}`}
                      >
                        <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden border border-line bg-surface">
                          {r.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={r.image} alt="" loading="lazy" className={`h-full w-full ${r.kind === "agency" || r.kind === "launch" ? "object-contain p-1" : "object-cover"}`} />
                          ) : (
                            <span className="font-mono text-[9px] uppercase text-ink-4">{g.label.slice(0, 3)}</span>
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-ink group-hover:text-accent">{r.name}</span>
                          {r.sub && <span className="block truncate font-mono text-[10px] uppercase tracking-[0.1em] text-ink-4">{r.sub}</span>}
                        </span>
                        <span aria-hidden className="text-ink-4 transition-transform group-hover:translate-x-1 group-hover:text-accent">
                          →
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
