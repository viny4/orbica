export const runtime = "edge";

// Edge cache for Your Sky's satellite photos. The first visitor's request is
// fetched from the public archive (Microsoft Planetary Computer / NASA GIBS)
// and stored in Cloudflare's cache; everyone after gets it straight from the
// edge, and cached photos keep showing if the archive is slow or down.
// A photo of a given scene and box never changes, so it is cached for a year.
// Only the two archives' image endpoints are allowed: this is not an open proxy.

const ALLOW = [/^https:\/\/planetarycomputer\.microsoft\.com\/api\/data\/v1\/item\/bbox\//, /^https:\/\/gibs\.earthdata\.nasa\.gov\//];
const YEAR = 31_536_000;

export async function GET(req: Request) {
  const u = new URL(req.url).searchParams.get("u");
  if (!u || u.length > 2000 || !ALLOW.some((r) => r.test(u))) return new Response("Not an allowed image source", { status: 400 });

  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(req.url, { method: "GET" });
  if (cache) {
    const hit = await cache.match(key);
    if (hit) return hit;
  }

  let up: Response;
  try {
    up = await fetch(u, { headers: { "User-Agent": "OrbicaBot/1.0 (https://orbica.space)" }, signal: AbortSignal.timeout(20_000) });
  } catch {
    return new Response(null, { status: 504, headers: { "Cache-Control": "no-store" } });
  }
  const type = up.headers.get("content-type") ?? "";
  if (!up.ok || !type.startsWith("image/")) {
    // a real "no such image" is worth remembering briefly; outages are not
    return new Response(null, { status: up.status === 404 ? 404 : 502, headers: { "Cache-Control": up.status === 404 ? "public, max-age=600" : "no-store" } });
  }
  const res = new Response(up.body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": `public, max-age=${YEAR}, s-maxage=${YEAR}, immutable`,
      "Access-Control-Allow-Origin": "*",
      "X-Orbica-Source": new URL(u).hostname,
    },
  });
  if (cache) await cache.put(key, res.clone()).catch(() => {});
  return res;
}
