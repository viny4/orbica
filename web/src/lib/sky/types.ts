// Shared types for the Your Sky observation engine (lib/sky/observe.ts), its
// worker (lib/sky/passWorker.ts) and the UI. Times are epoch milliseconds
// (UTC); angles are degrees; distances are kilometres.

export interface Observer {
  lat: number;
  lng: number;
  /** Height above sea level in km (0 when unknown). */
  heightKm: number;
  name: string;
}

/** Where a satellite is, seen from the observer, at one instant. */
export interface Look {
  t: number;
  /** Sub-satellite point. */
  lat: number;
  lng: number;
  altKm: number;
  /** Inertial speed, km/s. */
  speedKmS: number;
  /** Compass bearing from the observer, 0 = north, clockwise. */
  azimuth: number;
  /** Angle above the observer's horizon (negative = below). */
  elevation: number;
  /** Straight-line distance observer → satellite. */
  rangeKm: number;
  /** d(range)/dt: negative = approaching, positive = moving away. */
  rangeRateKmS: number;
  /** In sunlight (not inside Earth's shadow). */
  sunlit: boolean;
}

export interface PassPoint {
  t: number;
  azimuth: number;
  elevation: number;
  rangeKm: number;
}

export type Darkness = "day" | "civil" | "nautical" | "astronomical" | "night";

/** Why a pass can or can't be seen with the naked eye. */
export type VisibilityReason =
  | "visible" // sunlit satellite, dark enough sky, high enough
  | "daylight" // the sky is too bright
  | "eclipsed" // the satellite is in Earth's shadow the whole time it's up
  | "low" // never climbs above the visibility threshold (10°)
  | "faint"; // geometrically fine, but too faint to see without optics

export interface Pass {
  /** `${norad}-${unix seconds of max}`: stable and shareable. */
  id: string;
  norad: number;
  /** Null when the satellite is already up at the start of the window. */
  rise: PassPoint | null;
  max: PassPoint;
  /** Null when it is still up at the end of the window. */
  set: PassPoint | null;
  /** Peak elevation ≥ 80°: effectively straight overhead. */
  overhead: boolean;
  /** Sunlit at any moment while ≥ 10° up. */
  sunlitWhileUp: boolean;
  /** Observer's sky at culmination. */
  darkness: Darkness;
  sunElevation: number;
  /** Naked-eye verdict and the reason for it. */
  visibility: VisibilityReason;
  /** The part of the pass that is actually visible (if any). */
  visibleFrom: number | null;
  visibleTo: number | null;
  /** Estimated brightness at culmination, when the object's standard magnitude is known. */
  magnitude: number | null;
}

export interface SunTimes {
  /** Each null when the event doesn't happen that day (polar day / night). */
  astronomicalDawn: number | null;
  nauticalDawn: number | null;
  civilDawn: number | null;
  sunrise: number | null;
  solarNoon: number;
  sunset: number | null;
  civilDusk: number | null;
  nauticalDusk: number | null;
  astronomicalDusk: number | null;
}

export interface MoonState {
  azimuth: number;
  elevation: number;
  /** 0 = new, 1 = full. */
  illumination: number;
  /** Waxing (true) or waning. */
  waxing: boolean;
  phaseName: string;
}

/** Messages to / from the pass worker. */
export type WorkerRequest = {
  id: number;
  observer: Observer;
  from: number;
  to: number;
  sats: { norad: number; l1: string; l2: string; stdMag: number | null }[];
};
export type WorkerResponse = { id: number; passes: Pass[]; ms: number } | { id: number; error: string };
