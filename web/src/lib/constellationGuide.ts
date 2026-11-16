// Plain-language guides for the major constellations: what each is for and
// why it is built the way it is. Only stable, published design facts live
// here; every number that changes (how many, how high, how fast it grows)
// comes from the live catalogue on the page. Where a programme's details are
// not public, the guide says so instead of guessing.

export interface ConstellationGuide {
  /** one line: what it is */
  what: string;
  /** why so many satellites, and why this orbit */
  why: string;
  /** how it works */
  how: string;
  /** what happens to dead satellites */
  end?: string;
  operator?: string;
  /** how sure we can be */
  confidence?: "published" | "partly-undisclosed";
}

const LEO_DECAY =
  "At this height a little air still drags on every satellite. A satellite that stops working sinks and burns up in the atmosphere within a few years without any help; operators also steer retired satellites down on purpose so they don't stay in the way as debris.";

export const GUIDES: Record<string, ConstellationGuide> = {
  starlink: {
    operator: "SpaceX",
    what: "Starlink is SpaceX's satellite internet network: a dish on the ground talks to whichever Starlink satellite is passing overhead, and that satellite relays the connection to the internet.",
    why: "Each satellite flies low (a few hundred kilometres up), which keeps the delay of the connection short, close to a fibre line. But a low satellite only sees a small patch of Earth and crosses the sky in minutes, so thousands are needed to make sure one is always above every customer.",
    how: "The satellites are arranged in shells: groups at the same height and tilt. Within a shell they sit in many evenly spaced orbital planes, rings that cross the equator at different longitudes, with satellites spaced evenly along each ring, like beads on many hoops around the Earth. As Earth turns underneath, the hoops sweep over every longitude. Newer satellites also pass traffic to each other by laser, so a connection can cross oceans without a ground station below.",
    end: LEO_DECAY,
    confidence: "published",
  },
  oneweb: {
    operator: "Eutelsat OneWeb",
    what: "OneWeb is a satellite internet network sold mainly to businesses, governments, airlines and ships rather than homes.",
    why: "It flies higher than Starlink (about 1,200 km), so each satellite covers a much larger area and far fewer satellites are needed, at the cost of a slightly longer delay.",
    how: "Its satellites sit in near-polar planes, rings that pass close to both poles, so as Earth rotates beneath them the whole planet, including the Arctic, gets coverage.",
    confidence: "published",
  },
  kuiper: {
    operator: "Amazon",
    what: "Kuiper is Amazon's satellite internet network, built to compete with Starlink.",
    why: "Like Starlink it uses low orbits (around 600 km) for a short connection delay, so it needs thousands of satellites to keep one overhead everywhere; Amazon's licence is for 3,236 satellites.",
    how: "It is organised in shells at three heights and tilts, filled plane by plane as launches arrive. The network is still being built, so counts here grow quickly.",
    end: LEO_DECAY,
    confidence: "published",
  },
  iridium: {
    operator: "Iridium Communications",
    what: "Iridium carries satellite phone calls and data anywhere on Earth, including the poles and the open ocean.",
    why: "66 active satellites are enough because each covers a wide area from about 780 km up and they relay calls to each other in space.",
    how: "The satellites fly in six polar planes, so together they form a net that covers the whole globe; extra spares wait in orbit to replace failures.",
    confidence: "published",
  },
  globalstar: {
    operator: "Globalstar",
    what: "Globalstar provides satellite phone and messaging services, and powers emergency texting from some smartphones.",
    why: "From about 1,400 km up each satellite covers a large area, so a few dozen are enough for most populated latitudes.",
    how: "Its planes are tilted 52° to the equator, focusing coverage on the latitudes where most people live rather than the poles.",
    confidence: "published",
  },
  gps: {
    operator: "United States Space Force",
    what: "GPS is the United States' satellite navigation system: every phone and car navigator that shows your position is timing signals from these satellites.",
    why: "A receiver needs at least four satellites in view at once to work out its position, so about 24 to 31 are kept in orbit to guarantee that everywhere.",
    how: "They fly about 20,200 km up in six planes tilted 55°, each going round the Earth twice a day. Each broadcasts its exact time and position; your receiver compares the arrival times to calculate where you are.",
    confidence: "published",
  },
  galileo: {
    operator: "European Union (EUSPA / ESA)",
    what: "Galileo is Europe's satellite navigation system, used alongside GPS by most modern phones.",
    why: "Like GPS it needs at least four satellites in view anywhere on Earth, so about 30 are planned.",
    how: "The satellites fly about 23,200 km up in three planes tilted 56°.",
    confidence: "published",
  },
  glonass: {
    operator: "Roscosmos",
    what: "GLONASS is Russia's satellite navigation system.",
    why: "It needs about 24 working satellites so at least four are in view everywhere.",
    how: "They fly about 19,100 km up in three planes tilted 64.8°, a steeper tilt than GPS that gives better coverage at high northern latitudes.",
    confidence: "published",
  },
  beidou: {
    operator: "China National Space Administration",
    what: "BeiDou is China's satellite navigation system, with global coverage since 2020.",
    why: "It combines several orbit types: medium-orbit satellites for global coverage and higher satellites that stay over Asia for extra accuracy there.",
    how: "Most satellites fly about 21,500 km up; others sit in geostationary and inclined geosynchronous orbits about 36,000 km up.",
    confidence: "published",
  },
  o3b: {
    operator: "SES",
    what: "O3b provides high-capacity internet links to ships, islands and remote areas.",
    why: "From about 8,000 km up each satellite covers a large area with a shorter delay than geostationary satellites, so a few dozen suffice.",
    how: "The satellites circle above the equator, covering the latitudes between about 50° north and south.",
    confidence: "published",
  },
  flock: {
    operator: "Planet Labs",
    what: "Flock is a fleet of shoebox-sized satellites that photograph Earth's land surface.",
    why: "Each satellite sees only a narrow strip, so a large flock is needed to image all of Earth's land roughly once a day.",
    how: "Most fly in sun-synchronous orbits, which pass over each place at the same local time every day so shadows and lighting are comparable between photos.",
    end: LEO_DECAY,
    confidence: "published",
  },
  skysat: {
    operator: "Planet Labs",
    what: "SkySat satellites take detailed photos and video of chosen places on Earth.",
    why: "A few dozen satellites let the same site be revisited several times a day.",
    how: "They fly in low orbits and point their cameras at requested targets.",
    confidence: "published",
  },
  lemur: {
    operator: "Spire Global",
    what: "Lemur satellites are small satellites that track ships and aircraft and collect weather data.",
    why: "Many small satellites in different orbits pick up ship (AIS) and aircraft (ADS-B) radio signals worldwide and measure the atmosphere using GPS signals passing through it.",
    how: "They fly in a variety of low orbits, many of them sun-synchronous.",
    end: LEO_DECAY,
    confidence: "published",
  },
  orbcomm: {
    operator: "ORBCOMM",
    what: "ORBCOMM satellites carry short data messages for tracking trucks, containers, ships and industrial equipment.",
    why: "Short messages don't need a satellite overhead all the time, so a few dozen satellites are enough.",
    how: "They fly about 750 km up in several planes.",
    confidence: "published",
  },
  yaogan: {
    what: "Yaogan is a series of Chinese government satellites, generally reported to be military reconnaissance satellites.",
    why: "Their exact purposes are not officially published. Analysts describe groups of three satellites flying in formation, consistent with locating ships by their radio emissions, alongside imaging and radar satellites.",
    how: "Orbits and counts below come from public tracking data; mission details are not confirmed by China.",
    confidence: "partly-undisclosed",
  },
  gonets: {
    operator: "Gonets",
    what: "Gonets is a Russian satellite messaging system for data and short messages.",
    why: "Like other store-and-forward systems it relays messages as satellites pass, so it needs only a few dozen satellites.",
    how: "The satellites fly about 1,500 km up.",
    confidence: "published",
  },
};

export const guideFor = (name: string) => GUIDES[name.toLowerCase().replace(/\s+/g, "")] ?? null;

/** Reference places by latitude, to make an orbit's tilt concrete. */
const PLACES: [number, string][] = [
  [1, "Singapore"],
  [19, "Mumbai"],
  [30, "Cairo"],
  [41, "New York"],
  [52, "London"],
  [56, "Moscow"],
  [60, "Oslo"],
  [64, "Reykjavík"],
  [71, "the north of Norway"],
  [78, "Svalbard"],
  [90, "the poles"],
];

/** The highest latitude a shell's ground tracks reach, and a place there. */
export function reach(inclinationDeg: number) {
  const lat = inclinationDeg > 90 ? 180 - inclinationDeg : inclinationDeg;
  const near = [...PLACES].reverse().find(([l]) => l <= lat + 0.5)?.[1] ?? "the equator";
  return { lat: Math.round(lat), near };
}
