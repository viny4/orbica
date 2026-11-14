import type { Metadata } from "next";
import YourSky from "@/components/sky/YourSky";

export const metadata: Metadata = {
  title: "Your sky — which satellites are over you — Orbica",
  description:
    "Pick any place on Earth and see which satellites had it in view over the last day, which come next, and when you can see the ISS or Tiangong with your own eyes. Replay any pass in 3D.",
  alternates: { canonical: "https://orbica.space/sky" },
};

export default function SkyPage() {
  return <YourSky />;
}
