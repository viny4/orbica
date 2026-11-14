"use client";

// Top-down "plan" of one pass, north up, centred on the place: the ground
// track, the swath edges, the closest approach and the satellite's position at
// the scene time. Local flat projection (fine at these scales).

import { useMemo } from "react";
import type { SatRec } from "satellite.js";
import { subPoint, swathEdges, trackAround, type Pass, type Place, type SubPoint } from "@/lib/sky/passes";

const SIZE = 320;

export function PassPlan({ pass, rec, place, sceneTime }: { pass: Pass; rec: SatRec; place: Place; sceneTime: number }) {
  const track = useMemo(() => trackAround(rec, pass.t, 8, 10), [rec, pass.t]);
  const edges = useMemo(() => (pass.sat.swathKm ? swathEdges(track, pass.sat.swathKm) : null), [track, pass.sat.swathKm]);

  // Scale: fit the larger of the swath and the miss distance, with margin.
  const spanKm = Math.max(pass.distKm * 1.6, (pass.sat.swathKm ?? 0) * 0.75, 300);
  const kmPerPx = (spanKm * 2) / SIZE;
  const cosLat = Math.cos((place.lat * Math.PI) / 180);
  const xy = (p: { lat: number; lng: number }) => {
    let dLng = p.lng - place.lng;
    if (dLng > 180) dLng -= 360;
    if (dLng < -180) dLng += 360;
    const xKm = dLng * 111.32 * cosLat;
    const yKm = (p.lat - place.lat) * 110.57;
    return [SIZE / 2 + xKm / kmPerPx, SIZE / 2 - yKm / kmPerPx] as const;
  };
  const path = (pts: SubPoint[]) => pts.map((p, i) => `${i ? "L" : "M"}${xy(p)[0].toFixed(1)},${xy(p)[1].toFixed(1)}`).join(" ");

  const closest = xy({ lat: pass.subLat, lng: pass.subLng });
  const now = subPoint(rec, sceneTime);
  const nowXY = now ? xy(now) : null;
  const scaleKm = niceScale(spanKm / 2);
  const scalePx = scaleKm / kmPerPx;
  const swathPoly = edges ? `${path(edges.left)} ${edges.right.slice().reverse().map((p) => `L${xy(p)[0].toFixed(1)},${xy(p)[1].toFixed(1)}`).join(" ")} Z` : null;

  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-auto w-full bg-void/60" role="img" aria-label={`Plan view: ${pass.sat.name} passed ${Math.round(pass.distKm)} km from ${place.name}`}>
      <defs>
        <clipPath id="plan-clip">
          <rect width={SIZE} height={SIZE} />
        </clipPath>
      </defs>
      {/* grid */}
      {[0.25, 0.5, 0.75].map((f) => (
        <g key={f} stroke="rgb(244 237 224 / 0.07)">
          <line x1={SIZE * f} x2={SIZE * f} y1={0} y2={SIZE} />
          <line y1={SIZE * f} y2={SIZE * f} x1={0} x2={SIZE} />
        </g>
      ))}
      <g clipPath="url(#plan-clip)">
        {swathPoly && <path d={swathPoly} fill="rgb(255 104 91 / 0.08)" stroke="none" />}
        {edges && (
          <>
            <path d={path(edges.left)} fill="none" stroke="rgb(255 104 91 / 0.6)" strokeDasharray="4 4" />
            <path d={path(edges.right)} fill="none" stroke="rgb(255 104 91 / 0.6)" strokeDasharray="4 4" />
          </>
        )}
        <path d={path(track)} fill="none" stroke="rgb(244 237 224 / 0.8)" strokeWidth={1.2} />
        {/* closest approach */}
        <line x1={SIZE / 2} y1={SIZE / 2} x2={closest[0]} y2={closest[1]} stroke="rgb(244 237 224 / 0.45)" strokeDasharray="2 3" />
        <rect x={closest[0] - 4} y={closest[1] - 4} width={8} height={8} transform={`rotate(45 ${closest[0]} ${closest[1]})`} fill="#f4ede0" />
        {nowXY && <circle cx={nowXY[0]} cy={nowXY[1]} r={4} fill="none" stroke="#f4ede0" strokeWidth={1.5} />}
      </g>
      {/* the place */}
      <g stroke="#ff685b" fill="none">
        <circle cx={SIZE / 2} cy={SIZE / 2} r={9} />
        <line x1={SIZE / 2 - 15} x2={SIZE / 2 - 5} y1={SIZE / 2} y2={SIZE / 2} />
        <line x1={SIZE / 2 + 5} x2={SIZE / 2 + 15} y1={SIZE / 2} y2={SIZE / 2} />
        <line y1={SIZE / 2 - 15} y2={SIZE / 2 - 5} x1={SIZE / 2} x2={SIZE / 2} />
        <line y1={SIZE / 2 + 5} y2={SIZE / 2 + 15} x1={SIZE / 2} x2={SIZE / 2} />
      </g>
      <g fontFamily="var(--font-mono)" fontSize={9} letterSpacing="0.12em" fill="rgb(244 237 224 / 0.7)">
        <text x={8} y={16}>PLAN · NORTH UP</text>
        {pass.sat.swathKm && (
          <text x={SIZE - 8} y={16} textAnchor="end">
            STRIP {pass.sat.swathKm.toLocaleString()} KM
          </text>
        )}
        <text x={SIZE - 8} y={SIZE - 10} textAnchor="end">
          CLOSEST {Math.round(pass.distKm).toLocaleString()} KM
        </text>
        <line x1={8} x2={8 + scalePx} y1={SIZE - 22} y2={SIZE - 22} stroke="rgb(244 237 224 / 0.7)" />
        <text x={8} y={SIZE - 10}>{scaleKm.toLocaleString()} KM</text>
      </g>
    </svg>
  );
}

function niceScale(km: number): number {
  const steps = [50, 100, 200, 250, 500, 1000, 2000];
  return steps.reduce((best, s) => (s <= km ? s : best), steps[0]);
}
