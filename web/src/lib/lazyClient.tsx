"use client";

// Client-only lazy component, loaded with a plain import() after mount.
//
// Use instead of `next/dynamic(..., { ssr: false })` inside client components:
// on Cloudflare (next-on-pages) that pattern compiles to a reference to a lazy
// chunk the edge bundle never defines ("async__chunk_N is not defined"). It
// made the homepage answer HTTP 500 for a month and silently broke the server
// render of /compare and the constellation pages.

import { useEffect, useState, type ComponentType, type ReactNode } from "react";

export function lazyClient<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
  fallback?: () => ReactNode,
): ComponentType<P> {
  function LazyClient(props: P) {
    const [Comp, setComp] = useState<ComponentType<P> | null>(null);
    useEffect(() => {
      let alive = true;
      loader().then((m) => alive && setComp(() => m.default));
      return () => {
        alive = false;
      };
    }, []);
    return Comp ? <Comp {...props} /> : <>{fallback?.() ?? null}</>;
  }
  return LazyClient;
}
