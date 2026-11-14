export const runtime = "edge";
import dynamic from "next/dynamic";

export const metadata = {
  title: "Live Satellite Tracker — every object in orbit, in real time — Orbica",
  description:
    "Watch 16,000+ satellites move around Earth in real time, propagated from the latest public orbital data. Search, track and follow any satellite, see which ones are in Earth's shadow, and scrub time forward or back.",
};

const GlobalTracker = dynamic(() => import("@/components/track/GlobalTracker"), {
  ssr: false,
  loading: () => (
    <div className="grid h-[calc(100svh-4rem)] w-full place-items-center bg-black font-mono text-xs uppercase tracking-[0.2em] text-ink-4">
      Connecting to the live satellite stream…
    </div>
  ),
});

// Full-bleed: lives outside the (main) layout's padded container so the globe
// fills the screen under the header. The heading stays in the page (for search
// engines and screen readers) but the HUD carries the visible title.
export default function TrackPage() {
  return (
    <div className="pt-16">
      <h1 className="sr-only">Live satellite tracker</h1>
      <GlobalTracker />
    </div>
  );
}
