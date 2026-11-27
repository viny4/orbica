"use client";

// Where the orbits live: a faint glass shell at the top of low Earth orbit
// (2,000 km), a ring at the GPS / Galileo altitude (MEO, ~20,200 km) and the
// geostationary belt over the equator (35,786 km), each labelled.

import { useMemo } from "react";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { EARTH_R, EARTH_KM } from "@/components/three/geo";

const r = (altKm: number) => EARTH_R * (1 + altKm / EARTH_KM);
const LEO_R = r(2000);
const MEO_R = r(20200);
const GEO_R = r(35786);

const SHELL_VERT = /* glsl */ `
  varying vec3 vN;
  void main() {
    vN = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const SHELL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying vec3 vN;
  void main() {
    float rim = pow(1.0 - abs(vN.z), 3.0);
    gl_FragColor = vec4(uColor * rim * 0.22, 1.0);
  }
`;

function ring(radius: number, inclinationDeg = 0): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const inc = (inclinationDeg * Math.PI) / 180;
  for (let i = 0; i <= 256; i++) {
    const a = (i / 256) * Math.PI * 2;
    const v = new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius);
    v.applyAxisAngle(new THREE.Vector3(1, 0, 0), inc);
    pts.push(v);
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

function Label({ position, color, children }: { position: [number, number, number]; color: string; children: React.ReactNode }) {
  return (
    <Html position={position} center style={{ pointerEvents: "none" }} zIndexRange={[10, 0]}>
      <div className="whitespace-nowrap font-mono text-[9px] uppercase tracking-[0.2em]" style={{ color, textShadow: "0 0 6px #000, 0 0 2px #000" }}>
        {children}
      </div>
    </Html>
  );
}

export function OrbitShells() {
  const uniforms = useMemo(() => ({ uColor: { value: new THREE.Color("#7df9ff") } }), []);
  const geo = useMemo(() => ring(GEO_R), []);
  const meo = useMemo(() => ring(MEO_R, 55), []);
  const leoEq = useMemo(() => ring(LEO_R), []);
  return (
    <group>
      {/* LEO: glass shell, brightest at its edge */}
      <mesh raycast={() => null}>
        <sphereGeometry args={[LEO_R, 64, 64]} />
        <shaderMaterial vertexShader={SHELL_VERT} fragmentShader={SHELL_FRAG} uniforms={uniforms} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
      <lineLoop geometry={leoEq} raycast={() => null}>
        <lineBasicMaterial color="#7df9ff" transparent opacity={0.18} depthWrite={false} />
      </lineLoop>
      <Label position={[0, LEO_R + 0.06, 0]} color="#7df9ff">LEO · up to 2,000 km</Label>

      {/* MEO: navigation satellites (GPS, Galileo) at ~55° inclination */}
      <lineLoop geometry={meo} raycast={() => null}>
        <lineBasicMaterial color="#ffd166" transparent opacity={0.16} depthWrite={false} />
      </lineLoop>
      <Label position={[MEO_R, 0, 0]} color="#ffd166">MEO · GPS 20,200 km</Label>

      {/* GEO: the geostationary belt over the equator */}
      <lineLoop geometry={geo} raycast={() => null}>
        <lineBasicMaterial color="#ff6b9d" transparent opacity={0.3} depthWrite={false} />
      </lineLoop>
      <Label position={[-GEO_R, 0.15, 0]} color="#ff6b9d">GEO belt · 35,786 km</Label>
    </group>
  );
}
