import type { Metadata } from "next";

export const runtime = "edge";

// A shared place. Link previews read this page's card (the newest clear
// satellite photo of the place, app/sky/og); people are sent straight on to
// /sky for the same place. /sky itself stays static.

type Q = { lat?: string; lng?: string; n?: string };

function parse(q: Q) {
  const lat = Number(q.lat);
  const lng = Number(q.lng);
  if (!q.lat || !q.lng || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat: lat.toFixed(4), lng: lng.toFixed(4), n: (q.n ?? "").slice(0, 80) };
}

export function generateMetadata({ searchParams }: { searchParams: Q }): Metadata {
  const p = parse(searchParams);
  const title = p?.n ? `Satellites over ${p.n} — Orbica` : "Your sky — Orbica";
  const description = p?.n
    ? `Every satellite passing over ${p.n}: what flew over this week, what comes next, and the real photos they took.`
    : "Every satellite over any place on Earth, and the real photos they took.";
  const og = p ? `/sky/og?${new URLSearchParams(p)}` : null;
  return {
    title,
    description,
    robots: { index: false },
    alternates: { canonical: "https://orbica.space/sky" },
    ...(og ? { openGraph: { title, description, images: [{ url: og, width: 1000, height: 525 }] }, twitter: { card: "summary_large_image", title, description, images: [og] } } : {}),
  };
}

export default function SkyShare({ searchParams }: { searchParams: Q }) {
  const p = parse(searchParams);
  const to = p ? `/sky?${new URLSearchParams(p)}` : "/sky";
  return (
    <main className="grid min-h-screen place-items-center bg-void text-ink">
      <meta httpEquiv="refresh" content={`0;url=${to}`} />
      <a href={to} className="font-mono text-xs uppercase tracking-[0.2em] text-accent">
        Opening {p?.n || "your sky"}…
      </a>
    </main>
  );
}
