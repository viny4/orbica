import type { Metadata } from "next";
import YourSky from "@/components/sky/YourSky";

export const metadata: Metadata = {
  title: "Your sky — which satellites are over you — Orbica",
  description:
    "Pick any place on Earth and see every satellite above it on real satellite imagery: what passed over in the last 24 hours, what comes next, how high each pass climbs and whether you can see it with your own eyes. Replay any pass on the map.",
  alternates: { canonical: "https://orbica.space/sky" },
};

export default function SkyPage() {
  return <YourSky />;
}
