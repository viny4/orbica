"use client";

// 3D stage for Your sky: Earth lit by the real Sun at the scene time, the
// chosen place as a reticle, and, for a selected pass, the satellite with its
// ground track, swath edges and the camera's coverage fan down to the ground.
//
// Loaded with a plain import() by the page (never next/dynamic ssr:false: on
// Cloudflare that broke the homepage's server render).

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Line, OrbitControls } from "@react-three/drei";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { SatRec } from "satellite.js";
import { Earth } from "@/components/three/Earth";
import { latLngAltToVec3, sunDirection, type Vec3 } from "@/components/three/geo";
import { PALETTE } from "@/lib/palette";
import { subPoint, swathEdges, trackAround, bearing, destination, type Pass, type Place } from "@/lib/sky/passes";

const LIFT_KM = 6; // draw surface lines just above the ground to avoid z-fighting

function CameraRig({ target, distance }: { target: Vec3; distance: number }) {
  const { camera } = useThree();
  const goal = useRef(new THREE.Vector3());
  // Fly once per new target, then hand the camera to the user (OrbitControls).
  const flying = useRef(false);
  const [tx, ty, tz] = target;
  useEffect(() => {
    goal.current.set(tx, ty, tz).normalize().multiplyScalar(distance);
    flying.current = true;
  }, [tx, ty, tz, distance]);
  // The user always wins: any drag or zoom ends the flight immediately.
  const { gl } = useThree();
  useEffect(() => {
    const stop = () => {
      flying.current = false;
    };
    const el = gl.domElement;
    el.addEventListener("pointerdown", stop);
    el.addEventListener("wheel", stop, { passive: true });
    return () => {
      el.removeEventListener("pointerdown", stop);
      el.removeEventListener("wheel", stop);
    };
  }, [gl]);
  useFrame((_, dt) => {
    if (!flying.current) return;
    camera.position.lerp(goal.current, 1 - Math.exp(-dt * 2.2));
    camera.lookAt(0, 0, 0);
    if (camera.position.distanceTo(goal.current) < 0.01) flying.current = false;
  });
  return null;
}

function Reticle({ place }: { place: Place }) {
  const pos = latLngAltToVec3(place.lat, place.lng, LIFT_KM);
  const quat = useMemo(() => {
    const n = new THREE.Vector3(...pos).normalize();
    return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  }, [pos]);
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (ring.current) ring.current.scale.setScalar(1 + 0.25 * Math.sin(clock.elapsedTime * 2.4));
  });
  return (
    <group position={pos} quaternion={quat}>
      <mesh ref={ring}>
        <ringGeometry args={[0.035, 0.042, 48]} />
        <meshBasicMaterial color={PALETTE.coral} transparent opacity={0.9} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <mesh>
        <circleGeometry args={[0.008, 24]} />
        <meshBasicMaterial color={PALETTE.coral} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

function PassScene({ pass, rec, sceneTime, place }: { pass: Pass; rec: SatRec; sceneTime: number; place: Place }) {
  const track = useMemo(() => trackAround(rec, pass.t, 12, 15), [rec, pass.t]);
  const trackPts = useMemo(() => track.map((p) => latLngAltToVec3(p.lat, p.lng, LIFT_KM)), [track]);
  const edges = useMemo(() => (pass.sat.swathKm ? swathEdges(track, pass.sat.swathKm) : null), [track, pass.sat.swathKm]);
  const leftPts = useMemo(() => edges?.left.map((p) => latLngAltToVec3(p.lat, p.lng, LIFT_KM)) ?? null, [edges]);
  const rightPts = useMemo(() => edges?.right.map((p) => latLngAltToVec3(p.lat, p.lng, LIFT_KM)) ?? null, [edges]);

  const now = subPoint(rec, sceneTime);
  const ahead = subPoint(rec, sceneTime + 10_000);
  if (!now) return null;
  const satPos = latLngAltToVec3(now.lat, now.lng, now.altKm);
  const groundPos = latLngAltToVec3(now.lat, now.lng, LIFT_KM);

  // Coverage fan: from the satellite down to both swath edges at this moment.
  let fan: Float32Array | null = null;
  if (pass.sat.swathKm && ahead) {
    const heading = bearing(now.lat, now.lng, ahead.lat, ahead.lng);
    const l = destination(now.lat, now.lng, heading - 90, pass.sat.swathKm / 2);
    const r = destination(now.lat, now.lng, heading + 90, pass.sat.swathKm / 2);
    fan = new Float32Array([...satPos, ...latLngAltToVec3(l.lat, l.lng, LIFT_KM), ...latLngAltToVec3(r.lat, r.lng, LIFT_KM)]);
  }
  const placePos = latLngAltToVec3(place.lat, place.lng, LIFT_KM);
  const closeNow = Math.abs(sceneTime - pass.t) < 90_000;

  return (
    <group>
      <Line points={trackPts} color={PALETTE.cream} lineWidth={1} transparent opacity={0.55} />
      {leftPts && <Line points={leftPts} color={PALETTE.coral} lineWidth={1} dashed dashSize={0.02} gapSize={0.015} transparent opacity={0.7} />}
      {rightPts && <Line points={rightPts} color={PALETTE.coral} lineWidth={1} dashed dashSize={0.02} gapSize={0.015} transparent opacity={0.7} />}
      {fan && (
        <mesh>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[fan, 3]} />
          </bufferGeometry>
          <meshBasicMaterial color={PALETTE.coral} transparent opacity={0.22} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}
      <Line points={[satPos, groundPos]} color={PALETTE.cream} lineWidth={0.8} transparent opacity={0.35} />
      {closeNow && <Line points={[satPos, placePos]} color={PALETTE.coral} lineWidth={1.4} />}
      <mesh position={satPos}>
        <sphereGeometry args={[0.018, 16, 16]} />
        <meshBasicMaterial color={PALETTE.cream} />
      </mesh>
    </group>
  );
}

export default function SkyGlobe({
  place,
  pass,
  rec,
  sceneTime,
}: {
  place: Place | null;
  pass: Pass | null;
  rec: SatRec | null;
  sceneTime: number;
}) {
  const sun = useMemo(() => new THREE.Vector3(...sunDirection(new Date(sceneTime))), [Math.floor(sceneTime / 60_000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const target: Vec3 = place ? latLngAltToVec3(place.lat, place.lng, 0) : [0.6, 0.5, 1];
  // Far enough to see the whole region and the pass around it.
  const distance = pass ? 5.2 : place ? 6.4 : 7.4;

  return (
    <Canvas camera={{ position: [0, 1.4, 7.4], fov: 35 }} dpr={[1, 1.75]} gl={{ antialias: true }}>
      <ambientLight intensity={0.25} />
      <directionalLight position={sun.clone().multiplyScalar(0.1)} intensity={2.2} />
      {/* Never spin the Earth itself: markers are placed in fixed Earth
          coordinates, so a spun globe would put them over the wrong spot.
          The idle drift comes from rotating the camera instead. */}
      <Earth spin={false} sunDirection={sun} />
      {place && <Reticle place={place} />}
      {place && pass && rec && <PassScene pass={pass} rec={rec} sceneTime={sceneTime} place={place} />}
      <CameraRig target={target} distance={distance} />
      <OrbitControls enablePan={false} minDistance={2.8} maxDistance={12} rotateSpeed={0.45} zoomSpeed={0.6} autoRotate={!place} autoRotateSpeed={0.35} />
    </Canvas>
  );
}
