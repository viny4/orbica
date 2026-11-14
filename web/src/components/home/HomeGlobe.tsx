"use client";

// Homepage globe: the real Earth lit by the real Sun, every tracked object as
// a live dot, and two ways to point it somewhere — tap the Earth to pick a
// place, or hover a story card to fly to its launch pad / satellite. Loaded
// after the page is interactive (via lazyClient), never during the first paint.

import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Stars } from "@react-three/drei";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Earth } from "@/components/three/Earth";
import { LiveDots } from "@/components/three/LiveDots";
import { GlobeControls } from "@/components/three/GlobeControls";
import { EARTH_R, latLngAltToVec3, sunDirection } from "@/components/three/geo";
import { PALETTE } from "@/lib/palette";

export type GeoPoint = { lat: number; lng: number; altKm?: number };

/** Inverse of latLngAltToVec3 for a point on (or above) the globe. */
function toLatLng(v: THREE.Vector3): { lat: number; lng: number } {
  const r = v.length();
  const lat = 90 - (Math.acos(THREE.MathUtils.clamp(v.y / r, -1, 1)) * 180) / Math.PI;
  let lng = (Math.atan2(v.z, -v.x) * 180) / Math.PI - 180;
  lng = ((lng + 540) % 360) - 180;
  return { lat, lng };
}

function Marker({ at, color, pulse }: { at: GeoPoint; color: string; pulse?: boolean }) {
  const pos = latLngAltToVec3(at.lat, at.lng, at.altKm ?? 8);
  const quat = useMemo(() => {
    const n = new THREE.Vector3(...pos).normalize();
    return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  }, [pos[0], pos[1], pos[2]]); // eslint-disable-line react-hooks/exhaustive-deps
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (ring.current && pulse) ring.current.scale.setScalar(1 + 0.35 * ((clock.elapsedTime * 0.9) % 1));
  });
  return (
    <group position={pos} quaternion={quat}>
      <mesh ref={ring}>
        <ringGeometry args={[0.045, 0.054, 48]} />
        <meshBasicMaterial color={color} transparent opacity={0.9} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <mesh>
        <circleGeometry args={[0.012, 20]} />
        <meshBasicMaterial color={color} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

// Fly to the current target once per change; any drag/zoom hands control back.
function CameraRig({ target, distance }: { target: GeoPoint | null; distance: number }) {
  const { camera, gl } = useThree();
  const goal = useRef(new THREE.Vector3());
  const flying = useRef(false);
  const key = target ? `${target.lat.toFixed(3)},${target.lng.toFixed(3)},${distance}` : null;
  useEffect(() => {
    if (!target) return;
    goal.current.set(...latLngAltToVec3(target.lat, target.lng, 0)).normalize().multiplyScalar(distance);
    flying.current = true;
    const stop = () => {
      flying.current = false;
    };
    gl.domElement.addEventListener("pointerdown", stop);
    return () => gl.domElement.removeEventListener("pointerdown", stop);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame((_, dt) => {
    if (!flying.current) return;
    camera.position.lerp(goal.current, 1 - Math.exp(-dt * 2.2));
    camera.lookAt(0, 0, 0);
    if (camera.position.distanceTo(goal.current) < 0.01) flying.current = false;
  });
  return null;
}

function PickSurface({ onPick }: { onPick: (p: { lat: number; lng: number }) => void }) {
  return (
    <mesh
      onClick={(e: ThreeEvent<MouseEvent>) => {
        if (e.delta > 5) return; // a drag, not a tap
        e.stopPropagation();
        onPick(toLatLng(e.point));
      }}
      onPointerOver={() => (document.body.style.cursor = "crosshair")}
      onPointerOut={() => (document.body.style.cursor = "")}
    >
      <sphereGeometry args={[EARTH_R * 1.001, 64, 64]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}

export default function HomeGlobe({
  place,
  focus,
  onPick,
  onCount,
  interactive = true,
}: {
  interactive?: boolean;
  place: GeoPoint | null;
  focus: GeoPoint | null;
  onPick: (p: { lat: number; lng: number }) => void;
  onCount?: (n: number) => void;
}) {
  const minute = Math.floor(Date.now() / 60_000);
  const sun = useMemo(() => new THREE.Vector3(...sunDirection(new Date(minute * 60_000))), [minute]);
  const target = focus ?? place;
  return (
    <Canvas
      camera={{ position: [3.2, 2.6, 6.4], fov: 38 }}
      dpr={[1, 1.75]}
      gl={{ antialias: true }}
      style={{ pointerEvents: interactive ? "auto" : "none" }}
    >
      <ambientLight intensity={0.22} />
      <directionalLight position={sun.clone().multiplyScalar(0.1)} intensity={2} />
      <Stars radius={90} depth={40} count={2500} factor={3.5} fade speed={0.4} />
      <Earth spin={false} sunDirection={sun} />
      <LiveDots onCount={onCount} />
      {interactive && <PickSurface onPick={onPick} />}
      {place && <Marker at={place} color={PALETTE.coral} pulse />}
      {focus && <Marker at={focus} color={PALETTE.cream} />}
      <CameraRig target={target} distance={focus ? 4.6 : 5.2} />
      <GlobeControls minDistance={2.6} maxDistance={11} autoRotate={!target} autoRotateSpeed={0.35} zoomOnWheel={false} captureScroll={false} />
    </Canvas>
  );
}
