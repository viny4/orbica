"use client";
// Real imagery of a launch pad: a close-up and the surrounding region
// (Sentinel-2 cloudless mosaic, EOX), each centred on the pad.
import { EOX_TILE, TileView } from "@/components/sky/PassImage";

export default function PadImagery({ lat, lng, name }: { lat: number; lng: number; name: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <TileView url={EOX_TILE} z={14} lat={lat} lng={lng} label="THE PAD · CLOSE-UP" credit="Sentinel-2 · EOX 2021" />
        <p className="mt-1 font-mono text-[10px] text-ink-4">{name} from orbit (cloud-free mosaic)</p>
      </div>
      <div>
        <TileView url={EOX_TILE} z={9} lat={lat} lng={lng} label="THE REGION" credit="Sentinel-2 · EOX 2021" />
        <p className="mt-1 font-mono text-[10px] text-ink-4">
          {Math.abs(lat).toFixed(3)}°{lat >= 0 ? "N" : "S"} · {Math.abs(lng).toFixed(3)}°{lng >= 0 ? "E" : "W"}
        </p>
      </div>
    </div>
  );
}
