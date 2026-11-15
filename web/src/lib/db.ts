// Call any public api_* Postgres function through PostgREST, from server or
// client code, without adding a route to lib/rpc.ts. Same anon key and
// read-only functions as rpcFetch; `revalidate` caches the response on the
// server (Next fetch cache).

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") || "";
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

export async function rpcCall<T>(fn: string, args: Record<string, unknown> = {}, revalidate = 300, timeoutMs = 8_000): Promise<T> {
  if (!SUPABASE_URL || !ANON) throw new Error("Supabase is not configured");
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(args)) if (v !== undefined && v !== null) qs.set(k, String(v));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}${qs.size ? `?${qs}` : ""}`, {
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}` },
      signal: ctrl.signal,
      next: { revalidate },
    } as RequestInit);
    if (!res.ok) throw new Error(`${fn} → ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** rpcCall that resolves `fallback` instead of throwing. */
export async function rpcSafe<T>(fn: string, args: Record<string, unknown>, fallback: T, revalidate = 300): Promise<T> {
  try {
    return await rpcCall<T>(fn, args, revalidate);
  } catch {
    return fallback;
  }
}
