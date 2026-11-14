"use client";

// Every tracked object as a live dot: positions propagated in the browser from
// the current TLEs (lib/localTracker), gliding between 2-second updates, and
// dimmed while inside Earth's shadow. A lighter sibling of the tracker's
// cloud (no picking, filters or colour modes) for showcase globes.

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { latLngAltToVec3, sunDirection } from "./geo";
import { LOCAL_TICK_MS, startLocalTracker } from "@/lib/localTracker";
import type { LivePos } from "@/lib/livePositions";

const VERT = `
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uMix;
  uniform float uFade;
  uniform vec3 uSun;
  attribute vec3 aPrev;
  varying vec3 vColor;
  void main() {
    vec3 p = mix(aPrev, position, uMix);
    float along = dot(p, uSun);
    float perp = length(p - along * uSun);
    float shadow = step(along, 0.0) * (1.0 - smoothstep(1.96, 2.04, perp));
    vColor = color * mix(1.0, 0.28, shadow) * uFade;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = uSize * uPixelRatio * (7.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;
const FRAG = `
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float core = smoothstep(0.2, 0.0, d);
    float halo = smoothstep(0.5, 0.05, d) * 0.4;
    gl_FragColor = vec4(vColor * (core * 1.4 + halo), core + halo);
  }
`;

// Steel for low orbit (most objects), cream for mid, warm for geostationary.
const LEO = new THREE.Color("#8cb8d8");
const MEO = new THREE.Color("#f4ede0");
const GEO = new THREE.Color("#ff9d8f");

export function LiveDots({ onCount, size = 4.6 }: { onCount?: (n: number) => void; size?: number }) {
  const ref = useRef<THREE.Points>(null);
  const { viewport } = useThree();
  const uniforms = useMemo(
    () => ({
      uSize: { value: size },
      uPixelRatio: { value: 1 },
      uMix: { value: 1 },
      uFade: { value: 0 },
      uSun: { value: new THREE.Vector3(1, 0, 0) },
    }),
    [size],
  );
  const tickStart = useRef(0);
  const last = useRef(new Map<number, [number, number, number]>());
  const onCountRef = useRef(onCount);
  onCountRef.current = onCount;

  useEffect(() => {
    const color = new THREE.Color();
    const stop = startLocalTracker((positions: LivePos[]) => {
      const geom = ref.current?.geometry;
      if (!geom) return;
      const n = positions.length;
      const pos = new Float32Array(n * 3);
      const prev = new Float32Array(n * 3);
      const col = new Float32Array(n * 3);
      const next = new Map<number, [number, number, number]>();
      positions.forEach((p, i) => {
        const [x, y, z] = latLngAltToVec3(p.lat, p.lng, p.altitude_km);
        pos.set([x, y, z], i * 3);
        const before = last.current.get(p.norad_id);
        const jump = !before || (before[0] - x) ** 2 + (before[1] - y) ** 2 + (before[2] - z) ** 2 > 0.04;
        prev.set(jump ? [x, y, z] : before, i * 3);
        next.set(p.norad_id, [x, y, z]);
        color.copy(p.altitude_km < 2000 ? LEO : p.altitude_km < 30000 ? MEO : GEO).multiplyScalar(0.75);
        col.set([color.r, color.g, color.b], i * 3);
      });
      last.current = next;
      // Reuse GPU buffers between ticks (fresh BufferAttributes every 2 s
      // would leave the old GL buffers behind); grow only when needed.
      const cur = geom.getAttribute("position") as THREE.BufferAttribute | undefined;
      if (!cur || cur.count < n) {
        const cap = Math.max(n, Math.ceil((cur?.count ?? 0) * 1.25));
        geom.dispose();
        for (const name of ["position", "aPrev", "color"]) {
          geom.setAttribute(name, new THREE.BufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage));
        }
      }
      for (const [name, arr] of [["position", pos], ["aPrev", prev], ["color", col]] as const) {
        const attr = geom.getAttribute(name) as THREE.BufferAttribute;
        (attr.array as Float32Array).set(arr);
        attr.needsUpdate = true;
      }
      geom.setDrawRange(0, n);
      geom.computeBoundingSphere();
      tickStart.current = performance.now();
      onCountRef.current?.(n);
    }, () => 0);
    return stop;
  }, []);

  useFrame((_, dt) => {
    uniforms.uPixelRatio.value = viewport.dpr;
    uniforms.uMix.value = Math.min(1, (performance.now() - tickStart.current) / LOCAL_TICK_MS);
    // fade the swarm in once the first positions land
    if (tickStart.current) uniforms.uFade.value = Math.min(1, uniforms.uFade.value + dt * 0.8);
    uniforms.uSun.value.set(...sunDirection(new Date())).normalize();
  });

  return (
    <points ref={ref} raycast={() => null}>
      <bufferGeometry />
      <shaderMaterial vertexShader={VERT} fragmentShader={FRAG} uniforms={uniforms} vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}
