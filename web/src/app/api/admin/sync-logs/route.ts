export const runtime = "edge";

import { SESSION_COOKIE, verifySession } from "@/lib/adminSession";

// Sync history for the /sync-logs admin page. Signed-in admins only: the
// session cookie is checked here, then the admin_sync_logs RPC is called with
// the service_role key (data/schemas/45_admin_sync_logs.sql). Same query
// string and response shape as the old Go endpoint: { total, data }.

function cookie(req: Request, name: string): string | undefined {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export async function GET(req: Request) {
  if (!(await verifySession(cookie(req, SESSION_COOKIE)))) {
    return Response.json({ error: "sign in required" }, { status: 401 });
  }
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!base || !key) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY not set" }, { status: 503 });

  const q = new URL(req.url).searchParams;
  const num = (v: string | null, d: number) => (v && /^\d{1,7}$/.test(v) ? Number(v) : d);
  const status = q.get("status");
  const res = await fetch(`${base}/rest/v1/rpc/admin_sync_logs`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_limit: num(q.get("limit"), 20),
      p_offset: num(q.get("offset"), 0),
      p_query: (q.get("query") || "").slice(0, 100),
      p_status: status === "success" || status === "failure" ? status : "all",
    }),
    cache: "no-store",
  }).catch(() => null);
  if (!res || !res.ok) return Response.json({ error: "Supabase unavailable" }, { status: 502 });
  return new Response(await res.text(), {
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
