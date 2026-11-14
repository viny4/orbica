"use client";

import { useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { latLngAltToVec3 } from "./geo";
import { PALETTE } from "@/lib/palette";

const COUNTRIES = [
  { name: "United States", lat: 37.0902, lng: -95.7129 },
  { name: "Canada", lat: 56.1304, lng: -106.3468 },
  { name: "Brazil", lat: -14.2350, lng: -51.9253 },
  { name: "United Kingdom", lat: 55.3781, lng: -3.4360 },
  { name: "France", lat: 46.2276, lng: 2.2137 },
  { name: "Germany", lat: 51.1657, lng: 10.4515 },
  { name: "Russia", lat: 61.5240, lng: 105.3188 },
  { name: "India", lat: 20.5937, lng: 78.9629 },
  { name: "China", lat: 35.8617, lng: 104.1954 },
  { name: "Japan", lat: 36.2048, lng: 138.2529 },
  { name: "Australia", lat: -25.2744, lng: 133.7751 },
  { name: "South Africa", lat: -30.5595, lng: 22.9375 },
];

const _point = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _toCam = new THREE.Vector3();

function CountryMarker({ name, lat, lng }: { name: string; lat: number; lng: number }) {
  const ref = useRef<THREE.Group>(null);
  const label = useRef<HTMLDivElement>(null);
  const pos = latLngAltToVec3(lat, lng, 10);
  const { camera } = useThree();

  // drei's <Html> is a DOM overlay: hiding the parent group does not hide it,
  // which is why far-side labels (Japan, China…) showed through the globe.
  // Toggle the label element itself, using the real line of sight (the camera
  // may be tilted, so its position alone isn't the view direction).
  useFrame(() => {
    if (!ref.current) return;
    _point.set(...pos);
    _normal.copy(_point).normalize();
    _toCam.copy(camera.position).sub(_point).normalize();
    const facing = _normal.dot(_toCam);
    const show = camera.position.length() < 5.8 && facing > 0.2;
    ref.current.visible = show;
    if (label.current) {
      label.current.style.opacity = show ? String(Math.min(1, (facing - 0.2) * 4)) : "0";
    }
  });

  return (
    <group ref={ref} position={pos}>
      <mesh>
        <sphereGeometry args={[0.006, 8, 8]} />
        <meshBasicMaterial color={PALETTE.cream} transparent opacity={0.6} />
      </mesh>
      {/* Fixed pixel size (no distanceFactor): labels used to balloon on zoom. */}
      <Html center position={[0, 0.03, 0]} style={{ pointerEvents: "none" }}>
        <div
          ref={label}
          style={{ opacity: 0, transition: "opacity 200ms" }}
          className="font-mono text-[9px] uppercase tracking-[0.2em] text-ink-3 whitespace-nowrap select-none [text-shadow:0_0_6px_rgb(0_0_0/0.9)]"
        >
          {name}
        </div>
      </Html>
    </group>
  );
}

export function CountryLabels() {
  return (
    <group>
      {COUNTRIES.map((c) => (
        <CountryMarker key={c.name} name={c.name} lat={c.lat} lng={c.lng} />
      ))}
    </group>
  );
}
