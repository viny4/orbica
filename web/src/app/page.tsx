export const runtime = "edge";
import { api } from "@/lib/api";
import { safe } from "@/components/EmptyState";
import { HomeExperience } from "@/components/home/HomeExperience";
// Ascent animation, replaced on the homepage by the real webcast (FlightVideo).
// import { FeaturedFlight } from "@/components/home/FeaturedFlight";
import { FlightVideo } from "@/components/home/FlightVideo";
import { youTubeId } from "@/lib/youtube";
import { Doors } from "@/components/home/Doors";
import { OnThisDayCarousel } from "@/components/home/OnThisDayCarousel";

// The homepage tells a few live stories instead of listing tables: a globe
// with every tracked object and one question ("what's over me?"), three things
// happening right now, one launch's real webcast with its timeline, three ways
// in, and a single "on this day" card. Everything comes from one RPC
// (api_home_briefing); if it fails, the globe and the doors still work.
export default async function Home() {
  const briefing = await safe(api.homeBriefing(), null);
  return (
    <div className="bg-void">
      <HomeExperience briefing={briefing} />
      {/* {briefing?.featured_flight?.timeline?.length ? <FeaturedFlight flight={briefing.featured_flight} /> : null} */}
      {briefing?.featured_flight?.video && youTubeId(briefing.featured_flight.video.url) && briefing.featured_flight.timeline?.length ? (
        <FlightVideo flight={briefing.featured_flight} />
      ) : null}
      <Doors />
      {briefing?.on_this_day.length ? <OnThisDayCarousel items={briefing.on_this_day} /> : null}
    </div>
  );
}
