export const runtime = "edge";

// Analytics ingest (tracking v3). The browser posts its event here; this edge
// function adds what only Cloudflare knows about the request — the visitor's
// network (ASN), city, coordinates, data centre, TLS — and passes both to the
// api_track_event_v3 RPC with the service_role key, so those server-side facts
// can't be forged by a browser. The database scores the hit for bots
// (data/schemas/44_tracking_v3.sql). The raw IP is only forwarded to be hashed;
// it is never stored.
//
// Needs SUPABASE_SERVICE_ROLE_KEY in the Pages project's settings. Without it
// this answers 503 and the tracker falls back to the old anon RPC.

type CfProps = {
  asn?: number; asOrganization?: string; colo?: string; continent?: string; country?: string;
  city?: string; region?: string; regionCode?: string; postalCode?: string; metroCode?: string;
  latitude?: string; longitude?: string; timezone?: string; isEUCountry?: string;
  httpProtocol?: string; tlsVersion?: string; clientTcpRtt?: number;
};

// next-on-pages keeps the Cloudflare request context (with request.cf) on this
// global symbol; that's what its getRequestContext() reads.
function cfProps(req: Request): CfProps {
  const ctx = (globalThis as Record<symbol, { cf?: CfProps } | undefined>)[Symbol.for("__cloudflare-request-context__")];
  return ctx?.cf ?? (req as unknown as { cf?: CfProps }).cf ?? {};
}

const MAX_BODY = 8_192;

// Per-IP limit: 30 events a minute. Kept in isolate memory, so it's best-effort
// (each Cloudflare isolate counts on its own) but stops a single client flooding
// the tracking tables. Fixed one-minute windows; the map is pruned as it grows.
const LIMIT = 30;
const WINDOW_MS = 60_000;
const hits = new Map<string, { n: number; reset: number }>();
function limited(ip: string): boolean {
  const now = Date.now();
  if (hits.size > 5_000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  const e = hits.get(ip);
  if (!e || e.reset <= now) {
    hits.set(ip, { n: 1, reset: now + WINDOW_MS });
    return false;
  }
  return ++e.n > LIMIT;
}

export async function POST(req: Request) {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!base || !key) return new Response(null, { status: 503 });

  const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  if (ip && limited(ip)) return new Response(null, { status: 429, headers: { "Retry-After": "60" } });

  // sendBeacon posts text/plain, fetch posts JSON: read the raw text either way.
  const text = await req.text();
  if (!text || text.length > MAX_BODY) return new Response(null, { status: 413 });
  let p: unknown;
  try {
    p = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!p || typeof p !== "object" || Array.isArray(p)) return new Response(null, { status: 400 });

  const cf = cfProps(req);
  const h = req.headers;
  const s = {
    ip: (h.get("cf-connecting-ip") || h.get("x-forwarded-for") || "").split(",")[0].trim(),
    user_agent: h.get("user-agent") || "",
    accept_language: h.get("accept-language") || "",
    ray: h.get("cf-ray") || "",
    country: cf.country || h.get("cf-ipcountry") || "",
    city: cf.city, region: cf.region, region_code: cf.regionCode,
    postal_code: cf.postalCode, metro_code: cf.metroCode,
    latitude: cf.latitude, longitude: cf.longitude, timezone: cf.timezone,
    continent: cf.continent, is_eu: cf.isEUCountry === "1",
    asn: cf.asn, as_org: cf.asOrganization, colo: cf.colo,
    http_protocol: cf.httpProtocol, tls_version: cf.tlsVersion, client_tcp_rtt: cf.clientTcpRtt,
  };

  try {
    const res = await fetch(`${base}/rest/v1/rpc/api_track_event_v3`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p, s }),
    });
    // The browser never needs a body; 502 tells it to fall back once.
    return new Response(null, { status: res.ok ? 204 : 502 });
  } catch {
    return new Response(null, { status: 502 });
  }
}
