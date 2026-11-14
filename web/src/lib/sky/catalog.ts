// The satellites "Your sky" reasons about, with what their cameras can do.
//
// Imagers: swath = width of the ground strip the instrument covers in one
// pass (km); pixel = ground size of one pixel at nadir (m). A place is "in
// view" on a pass when the ground track passes within swath / 2 of it.
// Optical cameras need daylight; radar sees through cloud and at night.
// Values are the published nominal figures for each mission's main imager.
//
// Stations have no survey camera here; they matter because you can see them
// with your own eyes when they cross a dark sky in sunlight.

export type SkyKind = "optical" | "radar" | "weather" | "station";

export interface SkySat {
  norad: number;
  name: string;
  operator: string;
  kind: SkyKind;
  instrument?: string;
  swathKm?: number;
  pixelM?: number;
  slug: string;
}

export const SKY_CATALOG: SkySat[] = [
  // High-detail optical
  { norad: 40697, name: "Sentinel-2A", operator: "ESA", kind: "optical", instrument: "MSI", swathKm: 290, pixelM: 10, slug: "sentinel-2a" },
  { norad: 42063, name: "Sentinel-2B", operator: "ESA", kind: "optical", instrument: "MSI", swathKm: 290, pixelM: 10, slug: "sentinel-2b" },
  { norad: 60989, name: "Sentinel-2C", operator: "ESA", kind: "optical", instrument: "MSI", swathKm: 290, pixelM: 10, slug: "sentinel-2c" },
  { norad: 39084, name: "Landsat 8", operator: "NASA / USGS", kind: "optical", instrument: "OLI", swathKm: 185, pixelM: 30, slug: "landsat-8" },
  { norad: 49260, name: "Landsat 9", operator: "NASA / USGS", kind: "optical", instrument: "OLI-2", swathKm: 185, pixelM: 30, slug: "landsat-9" },
  { norad: 41877, name: "Resourcesat-2A", operator: "ISRO", kind: "optical", instrument: "AWiFS", swathKm: 740, pixelM: 56, slug: "resourcesat-2a" },
  // Radar
  { norad: 39634, name: "Sentinel-1A", operator: "ESA", kind: "radar", instrument: "C-SAR (IW)", swathKm: 250, pixelM: 10, slug: "sentinel-1a" },
  { norad: 62261, name: "Sentinel-1C", operator: "ESA", kind: "radar", instrument: "C-SAR (IW)", swathKm: 250, pixelM: 10, slug: "sentinel-1c" },
  { norad: 31698, name: "TerraSAR-X", operator: "DLR", kind: "radar", instrument: "X-band SAR", swathKm: 30, pixelM: 3, slug: "terrasar-x" },
  // Wide-area / weather
  { norad: 41335, name: "Sentinel-3A", operator: "ESA / EUMETSAT", kind: "weather", instrument: "OLCI", swathKm: 1270, pixelM: 300, slug: "sentinel-3a" },
  { norad: 43437, name: "Sentinel-3B", operator: "ESA / EUMETSAT", kind: "weather", instrument: "OLCI", swathKm: 1270, pixelM: 300, slug: "sentinel-3b" },
  { norad: 25994, name: "Terra", operator: "NASA", kind: "weather", instrument: "MODIS", swathKm: 2330, pixelM: 250, slug: "terra" },
  { norad: 27424, name: "Aqua", operator: "NASA", kind: "weather", instrument: "MODIS", swathKm: 2330, pixelM: 250, slug: "aqua" },
  { norad: 37849, name: "Suomi NPP", operator: "NASA / NOAA", kind: "weather", instrument: "VIIRS", swathKm: 3040, pixelM: 375, slug: "suomi-npp" },
  { norad: 43013, name: "NOAA-20", operator: "NOAA", kind: "weather", instrument: "VIIRS", swathKm: 3040, pixelM: 375, slug: "noaa-20-jpss-1" },
  { norad: 54234, name: "NOAA-21", operator: "NOAA", kind: "weather", instrument: "VIIRS", swathKm: 3040, pixelM: 375, slug: "noaa-21-jpss-2" },
  { norad: 38771, name: "MetOp-B", operator: "EUMETSAT", kind: "weather", instrument: "AVHRR", swathKm: 2900, pixelM: 1100, slug: "metop-b" },
  { norad: 43689, name: "MetOp-C", operator: "EUMETSAT", kind: "weather", instrument: "AVHRR", swathKm: 2900, pixelM: 1100, slug: "metop-c" },
  { norad: 43010, name: "Fengyun-3D", operator: "CMA", kind: "weather", instrument: "MERSI-II", swathKm: 2900, pixelM: 250, slug: "fengyun-3d" },
  // Crewed stations
  { norad: 25544, name: "ISS", operator: "NASA / Roscosmos / ESA / JAXA / CSA", kind: "station", slug: "iss-zarya" },
  { norad: 48274, name: "Tiangong", operator: "CMSA", kind: "station", slug: "css-tianhe" },
];

export const KIND_LABEL: Record<SkyKind, string> = {
  optical: "Detailed photo",
  radar: "Radar",
  weather: "Wide view",
  station: "Crewed station",
};
