import { ImageResponse } from "next/og";

export const runtime = "edge";

// The link-preview image for a shared /sky place: its newest clear Sentinel-2
// photo (public archive), or a branded card with the place name (?card=1 forces it). Falls back to a
// plain card when the archive has nothing clear or doesn't answer in time.

const STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search";
const RENDER = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox";

async function latestClear(lat: number, lng: number) {
  const d = 0.0005;
  const q = new URLSearchParams({
    collections: "sentinel-2-l2a",
    bbox: [lng - d, lat - d, lng + d, lat + d].join(","),
    datetime: `${new Date(Date.now() - 120 * 86_400_000).toISOString()}/${new Date().toISOString()}`,
    "filter-lang": "cql2-text",
    filter: "eo:cloud_cover<15",
    sortby: "-datetime",
    limit: "1",
  });
  const r = await fetch(`${STAC}?${q}`, { signal: AbortSignal.timeout(4000) });
  if (!r.ok) return null;
  const f = ((await r.json()) as { features?: { id: string; properties: { datetime: string } }[] }).features?.[0];
  if (!f) return null;
  const dLat = 5 / 111.32;
  const dLng = 5 / (111.32 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  const bbox = [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map((v) => v.toFixed(5)).join(",");
  const wLng = dLng * (1200 / 630);
  const wide = [lng - wLng, lat - dLat, lng + wLng, lat + dLat].map((v) => v.toFixed(5)).join(",");
  return {
    jpg: `${RENDER}/${wide}/1000x525.jpg?collection=sentinel-2-l2a&item=${encodeURIComponent(f.id)}&assets=visual&asset_bidx=visual%7C1,2,3&nodata=0`,
    src: `${RENDER}/${bbox}/630x630.jpg?collection=sentinel-2-l2a&item=${encodeURIComponent(f.id)}&assets=visual&asset_bidx=visual%7C1,2,3&nodata=0`,
    when: new Date(f.properties.datetime).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }),
    sat: f.id.slice(0, 3).replace("S2", "Sentinel-2"),
  };
}

export async function GET(req: Request) {
  const u = new URL(req.url);
  const lat = Number(u.searchParams.get("lat"));
  const lng = Number(u.searchParams.get("lng"));
  const name = (u.searchParams.get("n") || "Your sky").slice(0, 60);
  const ok = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const photo = ok ? await latestClear(lat, lng).catch(() => null) : null;
  // A real photo goes out as a ~150 kB JPEG straight from the archive
  // (WhatsApp and others drop preview images much over 300 kB; a rendered
  // PNG of a photo is ~1 MB). The branded card is the fallback.
  if (photo && u.searchParams.get("card") !== "1") {
    return new Response(null, { status: 302, headers: { Location: new URL(`/sky/img?u=${encodeURIComponent(photo.jpg)}`, req.url).toString(), "Cache-Control": "public, max-age=86400, s-maxage=86400" } });
  }

  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, display: "flex", background: "#05080d", color: "#f2f5f8" }}>
        {photo ? (
          <div style={{ width: 630, height: 630, display: "flex", position: "relative" }}>
            {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
            <img src={photo.src} width={630} height={630} style={{ objectFit: "cover" }} />
            <div style={{ position: "absolute", left: 297, top: 297, width: 36, height: 36, borderRadius: 18, border: "3px solid #7cc4ff", display: "flex" }} />
          </div>
        ) : null}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 56 }}>
          <div style={{ display: "flex", fontSize: 20, letterSpacing: 6, color: "#7cc4ff", textTransform: "uppercase" }}>Orbica · Your sky</div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: 30, color: "#8a94a3" }}>Every satellite over</div>
            <div style={{ display: "flex", fontSize: name.length > 22 ? 52 : 68, lineHeight: 1.05, marginTop: 8 }}>{name}</div>
            {photo ? (
              <div style={{ display: "flex", fontSize: 22, color: "#8a94a3", marginTop: 24 }}>
                {photo.sat} photo · {photo.when} · 10 km square
              </div>
            ) : null}
          </div>
          <div style={{ display: "flex", fontSize: 22, color: "#8a94a3" }}>orbica.space/sky</div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: { "Cache-Control": "public, max-age=86400, s-maxage=86400" } },
  );
}
