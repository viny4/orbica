"use client";

// Every tracked object as a small, lit 3D satellite: a gold-foil bus, two
// solar-panel wings across its track, an antenna dish facing Earth. One
// instanced draw call for the whole catalogue. Each satellite glides from its
// previous to its current position on the GPU (same buffers as the tracker's
// picking layer), points along its direction of travel, keeps a roughly
// constant on-screen size (growing a little as you zoom in), is lit by the
// real Sun, and dims inside Earth's shadow.

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

function part(g: THREE.BufferGeometry, id: number, x = 0, y = 0, z = 0) {
  g.translate(x, y, z);
  const flat = g.index ? g.toNonIndexed() : g;
  flat.deleteAttribute("uv");
  flat.setAttribute("aPart", new THREE.BufferAttribute(new Float32Array(flat.getAttribute("position").count).fill(id), 1));
  return flat;
}

/** Local frame: x = across the track (wing span), y = away from Earth, z = direction of travel. */
function satelliteGeometry(): THREE.BufferGeometry {
  return mergeGeometries(
    [
      part(new THREE.BoxGeometry(0.62, 0.62, 0.9), 0), // bus, gold foil
      part(new THREE.BoxGeometry(1.7, 0.035, 0.62), 1, 1.33), // right wing
      part(new THREE.BoxGeometry(1.7, 0.035, 0.62), 1, -1.33), // left wing
      part(new THREE.BoxGeometry(0.42, 0.05, 0.05), 2, 0.5), // right yoke
      part(new THREE.BoxGeometry(0.42, 0.05, 0.05), 2, -0.5), // left yoke
      part(new THREE.CylinderGeometry(0.04, 0.27, 0.15, 8, 1, true), 2, 0, -0.42, 0.12), // dish, facing Earth
    ],
    false,
  )!;
}

const VERT = /* glsl */ `
  uniform float uMix;
  uniform vec3 uSun;
  uniform float uScale;
  attribute vec3 iPos;
  attribute vec3 iPrev;
  attribute vec3 iColor;
  attribute float iScale;
  attribute float aPart;
  varying vec3 vN;
  varying vec3 vWorld;
  varying vec3 vTint;
  varying float vPart;
  varying float vShadow;
  void main() {
    vec3 c = mix(iPrev, iPos, uMix);
    vec3 up = normalize(c);
    vec3 fwd = iPos - iPrev;
    fwd -= dot(fwd, up) * up;
    float fl = length(fwd);
    vec3 helper = abs(up.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    fwd = fl > 1e-7 ? fwd / fl : normalize(cross(helper, up));
    vec3 right = normalize(cross(fwd, up));
    float depth = max(-(modelViewMatrix * vec4(c, 1.0)).z, 0.05);
    float s = uScale * pow(depth, 0.75) * iScale;
    vec3 world = c + (right * position.x + up * position.y + fwd * position.z) * s;
    vN = right * normal.x + up * normal.y + fwd * normal.z;
    vWorld = world;
    vTint = iColor;
    vPart = aPart;
    float along = dot(c, uSun);
    float perp = length(c - along * uSun);
    vShadow = step(along, 0.0) * (1.0 - smoothstep(1.96, 2.04, perp));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uSun;
  varying vec3 vN;
  varying vec3 vWorld;
  varying vec3 vTint;
  varying float vPart;
  varying float vShadow;
  void main() {
    vec3 n = normalize(vN);
    vec3 l = normalize(uSun);
    vec3 v = normalize(cameraPosition - vWorld);
    if (dot(n, v) < 0.0) n = -n; // thin wings and the open dish are two-sided
    vec3 h = normalize(l + v);
    float diff = max(dot(n, l), 0.0);
    float nh = max(dot(n, h), 0.0);
    vec3 base;
    float spec;
    if (vPart < 0.5) {
      base = mix(vec3(0.86, 0.66, 0.28), vTint, 0.22); // multilayer insulation foil
      spec = pow(nh, 18.0) * 0.85;
    } else if (vPart < 1.5) {
      base = vec3(0.05, 0.12, 0.29); // solar cells
      spec = pow(nh, 90.0) * 1.8 + pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.18;
    } else {
      base = vec3(0.83, 0.86, 0.9); // white / silver structure
      spec = pow(nh, 32.0) * 0.5;
    }
    float lit = 1.0 - 0.85 * vShadow;
    float tint = clamp(max(max(vTint.r, vTint.g), vTint.b) * 1.6, 0.0, 1.0); // dimmed when the tracker dims
    vec3 col = (base * (0.22 + 0.9 * diff * lit) + spec * lit) * mix(0.35, 1.0, tint);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const NAMES = ["iPos", "iPrev", "iColor"] as const;

/** Camera distance (scene units, Earth radius 2) below which the 3D models
 *  show. From further out they read as dashes, so the glowing dots carry it. */
export const SWARM_NEAR = 3.4;

export function SatelliteSwarm({
  pos,
  col,
  prev,
  uniforms,
  hideIndex = -1,
}: {
  pos: Float32Array;
  col: Float32Array;
  prev: Float32Array;
  /** The tracker's dot uniforms: uMix (glide) and uSun are shared by reference. */
  uniforms: { uMix: { value: number }; uSun: { value: THREE.Vector3 } };
  /** One instance to hide (the ISS, drawn as its real model instead). */
  hideIndex?: number;
}) {
  const mesh = useRef<THREE.Mesh>(null);
  useFrame(({ camera }) => {
    if (mesh.current) mesh.current.visible = camera.position.length() < SWARM_NEAR;
  });
  const base = useMemo(() => satelliteGeometry(), []);
  const geom = useMemo(() => {
    const g = new THREE.InstancedBufferGeometry();
    for (const name of ["position", "normal", "aPart"]) g.setAttribute(name, base.getAttribute(name));
    g.instanceCount = 0;
    return g;
  }, [base]);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uMix: uniforms.uMix, uSun: uniforms.uSun, uScale: { value: 0.0042 } },
        vertexShader: VERT,
        fragmentShader: FRAG,
        side: THREE.DoubleSide,
      }),
    [uniforms],
  );

  useEffect(() => {
    const n = pos.length / 3;
    const cur = geom.getAttribute("iPos") as THREE.InstancedBufferAttribute | undefined;
    if (!cur || cur.count < n) {
      const cap = Math.max(n, Math.ceil((cur?.count ?? 0) * 1.25), 1024);
      geom.dispose(); // release the old GPU buffers before growing
      for (const name of NAMES) geom.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage));
      geom.setAttribute("iScale", new THREE.InstancedBufferAttribute(new Float32Array(cap).fill(1), 1).setUsage(THREE.DynamicDrawUsage));
    }
    const src = { iPos: pos, iPrev: prev, iColor: col };
    for (const name of NAMES) {
      const a = geom.getAttribute(name) as THREE.InstancedBufferAttribute;
      (a.array as Float32Array).set(src[name]);
      a.needsUpdate = true;
    }
    const sc = geom.getAttribute("iScale") as THREE.InstancedBufferAttribute;
    (sc.array as Float32Array).fill(1);
    if (hideIndex >= 0 && hideIndex < n) (sc.array as Float32Array)[hideIndex] = 0;
    sc.needsUpdate = true;
    geom.instanceCount = n;
  }, [pos, col, prev, geom, hideIndex]);

  useEffect(
    () => () => {
      geom.dispose();
      base.dispose();
      material.dispose();
    },
    [geom, base, material],
  );

  return <mesh ref={mesh} geometry={geom} material={material} frustumCulled={false} raycast={() => null} />;
}
