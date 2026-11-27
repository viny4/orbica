"use client";

import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Stars, Html, Line } from "@react-three/drei";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Earth } from "@/components/three/Earth";
import { latLngAltToVec3, groundTrack, propagateTLE, getOrbitalElements, EARTH_R, type GeoPos } from "@/components/three/geo";
import { useInView } from "@/components/three/useInView";
import { WebGLGuard, WebGLFallback } from "@/components/three/WebGLGuard";
import { Footprint } from "@/components/three/Footprint";
import { OrbitPath } from "@/components/three/OrbitPath";
import { SkyObjects } from "@/components/three/SkyObjects";
import ISSHub from "./ISSHub";
import { LOCATION_NOTE, reportLocation } from "@/hooks/useAnalytics";
import TelemetryPanel, { type TrackedSat } from "./TelemetryPanel";
import TimeMachine from "./TimeMachine";
import ISSModel from "@/components/three/ISSModel";
import { SatelliteSwarm, SWARM_NEAR } from "./SatelliteSwarm";
import { OrbitShells } from "./OrbitShells";
import ProceduralSatelliteModel from "@/components/three/ProceduralSatelliteModel";
import { CountryLabels } from "@/components/three/CountryLabels";
import { apiFetch } from "@/lib/clientApi";
import { HudFrame } from "@/components/hud/Frame";
import { HudProvenance } from "@/components/hud/Provenance";
import { decodeLivePositions, type LivePos } from "@/lib/livePositions";
import { LOCAL_TICK_MS } from "@/lib/localTracker";
import { startLocalTracker, rpcEnabled } from "@/lib/localTracker";
import { PALETTE } from "@/lib/palette";
import { GlobeControls } from "@/components/three/GlobeControls";

interface Meta {
  id: string; // slug
  name: string;
  purpose: string | null;
  constellation: string | null;
  owner: string | null;
  orbit: string | null;
}
interface Tracked {
  norad: number;
  name: string;
  slug: string;
  line1: string;
  line2: string;
}

// Palette cycled through as objects are added, so each tracked satellite keeps
// a stable colour across the orbit path, marker and list.
const TRACK_COLORS = ["#7df9ff", "#ffd166", "#6ee7a8", "#ff6b9d", "#c792ea", "#ff9e64"];

type ColorMode = "orbit" | "purpose" | "constellation";

const BAND_COLORS: Record<string, string> = { LEO: "#7df9ff", MEO: "#ffd166", GEO: "#ff6b9d" };
const band = (a: number) => (a < 2000 ? "LEO" : a < 30000 ? "MEO" : "GEO");
const PURPOSE_COLORS: Record<string, string> = {
  Communications: "#7df9ff", Navigation: "#ffd166", Weather: "#9b8cff",
  "Earth Observation": "#6ee7a8", "Space Telescope": "#ff9e64",
  "Human Spaceflight": "#ff6b9d", "Planetary Science": "#c792ea", Technology: "#8aa0c8",
};
const CONSTELLATION_COLORS: Record<string, string> = {
  Starlink: "#7df9ff", OneWeb: "#ffd166", GPS: "#6ee7a8", Galileo: "#9b8cff",
  Iridium: "#ff9e64", Globalstar: "#ff6b9d",
};
const DIM = "#36456a";

function colorFor(mode: ColorMode, p: LivePos, m?: Meta): string {
  if (mode === "orbit") return BAND_COLORS[band(p.altitude_km)];
  if (mode === "purpose") return (m?.purpose && PURPOSE_COLORS[m.purpose]) || DIM;
  return (m?.constellation && CONSTELLATION_COLORS[m.constellation]) || DIM;
}
function categoryOf(mode: ColorMode, p: LivePos, m?: Meta): string {
  if (mode === "orbit") return band(p.altitude_km);
  if (mode === "purpose") return m?.purpose || "Other";
  return m?.constellation || "Other";
}

function getBearing(lat1: number, lng1: number, lat2: number, lng2: number) {
  const dLon = (lng2 - lng1) * (Math.PI / 180);
  const l1 = lat1 * (Math.PI / 180);
  const l2 = lat2 * (Math.PI / 180);
  const y = Math.sin(dLon) * Math.cos(l2);
  const x = Math.cos(l1) * Math.sin(l2) - Math.sin(l1) * Math.cos(l2) * Math.cos(dLon);
  return (Math.atan2(y, x) * (180 / Math.PI) + 360) % 360;
}

function getDirection(bearing: number) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW", "N"];
  return dirs[Math.round(bearing / 45)];
}

function getElevation(userLat: number, userLng: number, satLat: number, satLng: number, satAlt: number) {
  const userVec = new THREE.Vector3(...latLngAltToVec3(userLat, userLng, 0));
  const satVec = new THREE.Vector3(...latLngAltToVec3(satLat, satLng, satAlt));
  const up = userVec.clone().normalize();
  const rel = satVec.clone().sub(userVec);
  rel.normalize();
  const cosTheta = up.dot(rel);
  return (Math.acos(cosTheta) * -180 / Math.PI) + 90;
}

function useConjunctions() {
  const [data, setData] = useState<any[]>([]);
  useEffect(() => {
    apiFetch("/api/v1/intel/conjunctions").then(r => r.ok ? r.json() : []).then(d => { if(Array.isArray(d)) setData(d); }).catch(() => {});
  }, []);
  return data;
}

function SkyCamera({ userCoords, active }: { userCoords: {lat: number, lng: number} | null, active: boolean }) {
  const { camera, gl } = useThree();
  // Start looking partway down toward the horizon (not straight up at the zenith)
  // so the horizon ring + N/E/S/W compass are visible for orientation.
  const rotRef = useRef({ x: 0, y: 0.7 });

  useEffect(() => {
    if (!active || !userCoords) {
      camera.up.set(0, 1, 0);
      return;
    }
    const v = latLngAltToVec3(userCoords.lat, userCoords.lng, 0.005);
    const up = new THREE.Vector3(...v).normalize();
    camera.position.set(v[0], v[1], v[2]);
    camera.up.copy(up);
    
    let isDragging = false;
    let prevX = 0; let prevY = 0;
    const onDown = (e: PointerEvent) => { isDragging = true; prevX = e.clientX; prevY = e.clientY; };
    const onUp = () => { isDragging = false; };
    const onMove = (e: PointerEvent) => {
      if (!isDragging) return;
      rotRef.current.x -= (e.clientX - prevX) * 0.005;
      rotRef.current.y += (e.clientY - prevY) * 0.005;
      rotRef.current.y = Math.max(-Math.PI/2, Math.min(Math.PI/2, rotRef.current.y));
      prevX = e.clientX; prevY = e.clientY;
    };
    
    const dom = gl.domElement;
    dom.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointermove", onMove);
    
    return () => {
      dom.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointermove", onMove);
    };
  }, [active, userCoords, camera, gl]);

  useFrame(() => {
    if (!active || !userCoords) return;
    const v = latLngAltToVec3(userCoords.lat, userCoords.lng, 0.005);
    const up = new THREE.Vector3(...v).normalize();
    camera.position.set(v[0], v[1], v[2]);
    camera.up.copy(up);

    const look = new THREE.Vector3(...v).normalize();
    const right = new THREE.Vector3().crossVectors(up, new THREE.Vector3(0,1,0)).normalize();
    if (right.lengthSq() < 0.01) right.set(1,0,0);
    const trueUp = new THREE.Vector3().crossVectors(right, look).normalize();
    
    look.applyAxisAngle(trueUp, rotRef.current.x);
    const rightAfterYaw = new THREE.Vector3().crossVectors(up, look).normalize();
    look.applyAxisAngle(rightAfterYaw, rotRef.current.y);

    camera.lookAt(v[0] + look.x, v[1] + look.y, v[2] + look.z);
  });

  return null;
}



// Local horizon ring + cardinal markers at the observer's location, so Sky View
// has a real frame of reference (where's the horizon, which way is N/E/S/W)
// instead of a disorienting starfield.
function HorizonDome({ userCoords }: { userCoords: { lat: number; lng: number } }) {
  const { ring, dirs } = useMemo(() => {
    const pos = new THREE.Vector3(...latLngAltToVec3(userCoords.lat, userCoords.lng, 0.003));
    const up = pos.clone().normalize();
    const worldUp = new THREE.Vector3(0, 1, 0);
    // North = global up projected onto the local horizon plane.
    const north = worldUp.clone().sub(up.clone().multiplyScalar(worldUp.dot(up))).normalize();
    const east = new THREE.Vector3().crossVectors(north, up).normalize();
    const R = 0.6;
    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      ringPts.push(
        pos.clone()
          .add(east.clone().multiplyScalar(Math.cos(a) * R))
          .add(north.clone().multiplyScalar(Math.sin(a) * R)),
      );
    }
    const at = (d: THREE.Vector3) => pos.clone().add(d.clone().multiplyScalar(R));
    return {
      ring: ringPts,
      dirs: [
        { t: "N", p: at(north) },
        { t: "E", p: at(east) },
        { t: "S", p: at(north.clone().negate()) },
        { t: "W", p: at(east.clone().negate()) },
      ],
    };
  }, [userCoords]);

  return (
    <group>
      <Line points={ring} color="#34d399" lineWidth={1.5} transparent opacity={0.45} />
      {dirs.map((d) => (
        <Html key={d.t} position={d.p.toArray()} center>
          <div className="text-[11px] font-mono font-semibold tracking-widest text-emerald-300/90 select-none pointer-events-none">
            {d.t}
          </div>
        </Html>
      ))}
    </group>
  );
}

// Ride-along: lock the camera just outside the tracked satellite, looking back
// at Earth, so the planet rotates beneath you as the satellite orbits. Re-derives
// the position every frame from the TLE (respecting the time-machine offset).
function RideAlongCamera({ line1, line2, offsetMin, active }: {
  line1: string; line2: string; offsetMin: number; active: boolean;
}) {
  const { camera } = useThree();
  useFrame(() => {
    if (!active) return;
    const p = propagateTLE(line1, line2, new Date(Date.now() + offsetMin * 60000));
    if (!p) return;
    const sat = new THREE.Vector3(...latLngAltToVec3(p.lat, p.lng, p.altKm));
    // Sit a little above the spacecraft (away from Earth) and look at the planet.
    const outward = sat.clone().normalize();
    camera.up.set(0, 1, 0);
    camera.position.copy(sat).add(outward.multiplyScalar(0.45));
    camera.lookAt(0, 0, 0);
  });
  return null;
}

// ── live stream ──────────────────────────────────────────────────────────────
function useTrackerStream() {
  const [positions, setPositions] = useState<LivePos[]>([]);
  const [status, setStatus] = useState<"connecting" | "live" | "down">("connecting");
  const wsRef = useRef<WebSocket | null>(null);
  const offsetRef = useRef(0);
  useEffect(() => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "";
    const url = apiUrl ? apiUrl.replace(/^http/, "ws") : "";
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout>;
    let stopLocal: (() => void) | undefined;
    let failures = 0;

    // No hub reachable: propagate every orbit in the browser instead. Same
    // positions, no server — see lib/localTracker.
    const goLocal = () => {
      if (stopLocal || !rpcEnabled()) return;
      setStatus("live");
      stopLocal = startLocalTracker(setPositions, () => offsetRef.current);
    };

    const connect = () => {
      if (stopLocal) return; // already running locally
      if (!url) { goLocal(); return; }
      try {
        ws = new WebSocket(`${url}/ws`);
      } catch {
        setStatus("down");
        goLocal();
        return;
      }
      wsRef.current = ws;
      ws.onopen = () => {
        failures = 0;
        setStatus("live");
        ws?.send(JSON.stringify({ action: "subscribe_all" }));
        if (offsetRef.current) ws?.send(JSON.stringify({ action: "set_time", offset_seconds: offsetRef.current }));
      };
      ws.onmessage = (e) => {
        const d = decodeLivePositions(e.data);
        if (d.length) setPositions(d);
      };
      ws.onclose = () => {
        setStatus("down");
        // One retry for a transient drop, then fall back for good.
        if (++failures >= 2) goLocal();
        else retry = setTimeout(connect, 3000);
      };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => { clearTimeout(retry); ws?.close(); stopLocal?.(); };
  }, []);
  const setOffset = useCallback((seconds: number) => {
    offsetRef.current = seconds;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ action: "set_time", offset_seconds: seconds }));
  }, []);
  return { positions, status, setOffset };
}

function useMeta() {
  const [meta, setMeta] = useState<Map<number, Meta>>(new Map());
  useEffect(() => {
    apiFetch("/api/v1/track/meta").then((r) => (r.ok ? r.json() : [])).then((rows: any[]) => {
      const m = new Map<number, Meta>();
      for (const r of rows) m.set(r.norad, { id: r.id, name: r.name, purpose: r.purpose, constellation: r.constellation, owner: r.owner, orbit: r.orbit });
      setMeta(m);
    }).catch(() => {});
  }, []);
  return meta;
}

function sunDirection(now: Date): [number, number, number] {
  const start = Date.UTC(now.getUTCFullYear(), 0, 0);
  const doy = Math.floor((now.getTime() - start) / 86400000);
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (doy + 10));
  const utc = now.getUTCHours() + now.getUTCMinutes() / 60;
  const lng = -15 * (utc - 12);
  const [x, y, z] = latLngAltToVec3(decl, lng, 0);
  return [x * 60, y * 60, z * 60];
}

function UserLocationMarker({ lat, lng }: { lat: number; lng: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const pos = useMemo(() => latLngAltToVec3(lat, lng, 0), [lat, lng]);

  useFrame(({ clock }) => {
    if (ref.current) {
      const scale = 1.0 + Math.sin(clock.getElapsedTime() * 5) * 0.15;
      ref.current.scale.set(scale, scale, scale);
    }
  });

  return (
    <group position={pos}>
      <mesh>
        <sphereGeometry args={[0.012, 16, 16]} />
        <meshBasicMaterial color="#10b981" />
      </mesh>
      <mesh ref={ref}>
        <ringGeometry args={[0.02, 0.04, 32]} />
        <meshBasicMaterial color="#10b981" transparent opacity={0.4} side={THREE.DoubleSide} />
      </mesh>
      <Html distanceFactor={5} center>
        <div className="text-[8px] font-mono tracking-widest text-success bg-black/80 px-1.5 py-0.5 border border-emerald-500/20 pointer-events-none uppercase whitespace-nowrap select-none">
          You
        </div>
      </Html>
    </group>
  );
}

// ── dots ─────────────────────────────────────────────────────────────────────
// Crisp dots: a bright core with a soft halo, sized in screen pixels (so they
// stay the same size on any display) and shrinking gently with distance.
const DotShader = {
  vertexShader: `
    uniform float uSize;
    uniform float uPixelRatio;
    uniform float uMix;
    uniform vec3 uSun;
    attribute vec3 aPrev;
    varying vec3 vColor;
    void main() {
      // Glide from the previous position to the new target across one tick.
      vec3 p = mix(aPrev, position, uMix);
      // Earth's shadow (cylindrical): dim satellites on the night side that
      // the Sun can't reach; sunlit ones keep their full glow.
      float along = dot(p, uSun);
      float perp = length(p - along * uSun);
      float shadow = step(along, 0.0) * (1.0 - smoothstep(1.96, 2.04, perp));
      vColor = color * mix(1.0, 0.28, shadow);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_PointSize = clamp(uSize * uPixelRatio * (7.0 / -mv.z), 1.5 * uPixelRatio, 9.0 * uPixelRatio);
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: `
    uniform float uDotFade;
    varying vec3 vColor;
    void main() {
      // a bright core in a soft halo; from afar these are the satellites, up
      // close SatelliteSwarm's 3D models take over and the dots fade back
      float d = length(gl_PointCoord - 0.5) * 2.0;
      if (d > 1.0) discard;
      float core = smoothstep(0.5, 0.0, d);
      float halo = pow(1.0 - d, 2.0) * 0.5;
      gl_FragColor = vec4(vColor * (core + halo) * uDotFade, 1.0);
    }
  `,
};

const _earth = new THREE.Sphere(new THREE.Vector3(), EARTH_R);
const _hit = new THREE.Vector3();
/**
 * The dot nearest the cursor among those actually visible: dots behind the
 * Earth are ignored, and the closest-to-the-ray wins (not the first hit along
 * it, which used to pick an arbitrary neighbour).
 */
function pickDot(e: ThreeEvent<MouseEvent | PointerEvent>, points: THREE.Points | null): number | null {
  if (!points) return null;
  const earthAt = e.ray.intersectSphere(_earth, _hit) ? e.ray.origin.distanceTo(_hit) : Infinity;
  let best: number | null = null;
  let bestD = Infinity;
  for (const it of e.intersections) {
    if (it.object !== points || it.index == null || it.distance > earthAt) continue;
    const d = it.distanceToRay ?? Infinity;
    if (d < bestD) {
      bestD = d;
      best = it.index;
    }
  }
  return best;
}

// ── cloud ────────────────────────────────────────────────────────────────────
/** The real ISS model at its live position, always (not only when selected). */
function AlwaysIss({ lat, lng, altKm }: { lat: number; lng: number; altKm: number }) {
  const pos = latLngAltToVec3(lat, lng, altKm);
  const quat = useMemo(() => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...pos).normalize()), [pos[0], pos[1], pos[2]]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <group position={pos} quaternion={quat} scale={0.38}>
      <ISSModel spin={false} />
    </group>
  );
}

function SatelliteCloud({ positions, meta, mode, filter, dim, showMesh, onPick, sun, issPrimary = false }: {
  positions: LivePos[]; meta: Map<number, Meta>; mode: ColorMode; filter: string | null; dim: boolean; showMesh: boolean;
  onPick: (p: LivePos) => void;
  sun: THREE.Vector3;
  issPrimary?: boolean;
}) {
  const ref = useRef<THREE.Points>(null);
  const linesRef = useRef<THREE.LineSegments>(null);
  const shown = useMemo(
    () => (filter ? positions.filter((p) => categoryOf(mode, p, meta.get(p.norad_id)) === filter) : positions),
    [positions, filter, mode, meta],
  );
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const [hover, setHover] = useState<LivePos | null>(null);
  useEffect(() => {
    document.body.style.cursor = hover ? "pointer" : "";
    return () => {
      document.body.style.cursor = "";
    };
  }, [hover]);

  const { camera, raycaster, viewport } = useThree();
  const dotUniforms = useMemo(
    () => ({ uSize: { value: 3.4 }, uPixelRatio: { value: 1 }, uMix: { value: 1 }, uSun: { value: new THREE.Vector3(1, 0, 0) }, uDotFade: { value: 1 } }),
    [],
  );
  const tickStart = useRef(0);
  useFrame(() => {
    dotUniforms.uPixelRatio.value = viewport.dpr;
    dotUniforms.uMix.value = Math.min(1, (performance.now() - tickStart.current) / LOCAL_TICK_MS);
    dotUniforms.uSun.value.copy(sun).normalize();
    dotUniforms.uDotFade.value = 0.3 + 0.7 * THREE.MathUtils.smoothstep(camera.position.length(), SWARM_NEAR - 0.6, SWARM_NEAR + 0.4);
    // Hit radius ~6 px on screen at any zoom (it was a fixed 0.08 units,
    // about 250 km, so empty clicks still caught a satellite).
    raycaster.params.Points = { threshold: 0.0045 * camera.position.length() };
  });

  const [posAttr, colAttr] = useMemo(() => {
    const posArr = new Float32Array(shown.length * 3);
    const colArr = new Float32Array(shown.length * 3);
    const colorObj = new THREE.Color();

    shown.forEach((p, i) => {
      const [x, y, z] = latLngAltToVec3(p.lat, p.lng, p.altitude_km);
      posArr[i * 3] = x;
      posArr[i * 3 + 1] = y;
      posArr[i * 3 + 2] = z;

      const cStr = colorFor(mode, p, meta.get(p.norad_id));
      colorObj.set(cStr);
      if (dim) {
        colorObj.multiplyScalar(0.12); // Faint background while tracking a specific satellite
      } else {
        colorObj.multiplyScalar(0.8);
      }
      colArr[i * 3] = colorObj.r;
      colArr[i * 3 + 1] = colorObj.g;
      colArr[i * 3 + 2] = colorObj.b;
    });

    return [posArr, colArr];
  }, [shown, mode, meta, dim]);

  // Where each dot was last tick, keyed by NORAD id, so the shader can glide
  // it to its new target even when the filtered list changes order.
  const lastPos = useRef(new Map<number, [number, number, number]>());
  const prevAttr = useMemo(() => {
    const arr = new Float32Array(posAttr.length);
    const next = new Map<number, [number, number, number]>();
    shown.forEach((p, i) => {
      const x = posAttr[i * 3], y = posAttr[i * 3 + 1], z = posAttr[i * 3 + 2];
      const before = lastPos.current.get(p.norad_id);
      // Unknown or far away (time-machine jump, new object): appear in place.
      const jump = !before || (before[0] - x) ** 2 + (before[1] - y) ** 2 + (before[2] - z) ** 2 > 0.04;
      arr[i * 3] = jump ? x : before[0];
      arr[i * 3 + 1] = jump ? y : before[1];
      arr[i * 3 + 2] = jump ? z : before[2];
      next.set(p.norad_id, [x, y, z]);
    });
    lastPos.current = next;
    return arr;
  }, [posAttr, shown]);

  // Upload into one growable pair of GPU buffers. Allocating fresh
  // BufferAttributes every tick left the old GL buffers for the garbage
  // collector (~400 KB of GPU memory per update on the full catalogue).
  const capacity = useRef(0);
  useEffect(() => {
    const points = ref.current;
    if (!points) return;
    const geom = points.geometry;
    const n = posAttr.length / 3;
    if (n > capacity.current || !geom.getAttribute("position")) {
      capacity.current = Math.max(n, Math.ceil(capacity.current * 1.25), 1024);
      const pos = new THREE.BufferAttribute(new Float32Array(capacity.current * 3), 3).setUsage(THREE.DynamicDrawUsage);
      const col = new THREE.BufferAttribute(new Float32Array(capacity.current * 3), 3).setUsage(THREE.DynamicDrawUsage);
      const prev = new THREE.BufferAttribute(new Float32Array(capacity.current * 3), 3).setUsage(THREE.DynamicDrawUsage);
      geom.dispose(); // releases the previous GL buffers
      geom.setAttribute("position", pos);
      geom.setAttribute("color", col);
      geom.setAttribute("aPrev", prev);
    }
    const pos = geom.getAttribute("position") as THREE.BufferAttribute;
    const col = geom.getAttribute("color") as THREE.BufferAttribute;
    const prev = geom.getAttribute("aPrev") as THREE.BufferAttribute;
    (pos.array as Float32Array).set(posAttr);
    (col.array as Float32Array).set(colAttr);
    (prev.array as Float32Array).set(prevAttr);
    pos.needsUpdate = true;
    col.needsUpdate = true;
    prev.needsUpdate = true;
    tickStart.current = performance.now();
    geom.setDrawRange(0, n);
    geom.computeBoundingSphere();
  }, [posAttr, colAttr, prevAttr]);
  useEffect(() => () => ref.current?.geometry.dispose(), []);

  const [linePosAttr, setLinePosAttr] = useState<Float32Array | null>(null);
  useEffect(() => {
    if (!showMesh || !posAttr) {
      setLinePosAttr(null);
      return;
    }
    const slIdx: number[] = [];
    shown.forEach((p, i) => {
      if (meta.get(p.norad_id)?.constellation === "Starlink") slIdx.push(i);
    });

    // Link satellites closer than sqrt(0.05) scene units. Bucket into a grid of
    // that cell size so each satellite only checks its 27 neighbouring cells —
    // O(n) instead of the ~25M pair checks the all-pairs loop did per update.
    const R2 = 0.05;
    const cell = Math.sqrt(R2);
    const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    const grid = new Map<string, number[]>();
    for (const i of slIdx) {
      const k = key(posAttr[i * 3], posAttr[i * 3 + 1], posAttr[i * 3 + 2]);
      const bucket = grid.get(k);
      if (bucket) bucket.push(i);
      else grid.set(k, [i]);
    }
    const lines: number[] = [];
    for (const a of slIdx) {
      const xA = posAttr[a * 3], yA = posAttr[a * 3 + 1], zA = posAttr[a * 3 + 2];
      const cx = Math.floor(xA / cell), cy = Math.floor(yA / cell), cz = Math.floor(zA / cell);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
            if (!bucket) continue;
            for (const b of bucket) {
              if (b <= a) continue; // each pair once
              const ex = xA - posAttr[b * 3], ey = yA - posAttr[b * 3 + 1], ez = zA - posAttr[b * 3 + 2];
              if (ex * ex + ey * ey + ez * ez < R2) lines.push(xA, yA, zA, posAttr[b * 3], posAttr[b * 3 + 1], posAttr[b * 3 + 2]);
            }
          }
    }
    setLinePosAttr(new Float32Array(lines));
  }, [posAttr, showMesh, shown, meta]);

  useEffect(() => {
    if (linesRef.current && linePosAttr) {
      linesRef.current.geometry.setAttribute("position", new THREE.BufferAttribute(linePosAttr, 3));
      linesRef.current.geometry.computeBoundingSphere();
    }
  }, [linePosAttr]);

  const sprite = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const grad = ctx.createRadialGradient(8, 8, 0, 8, 8, 8);
      grad.addColorStop(0, "rgba(255, 255, 255, 1)");
      grad.addColorStop(0.3, "rgba(255, 255, 255, 0.7)");
      grad.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 16, 16);
    }
    const tex = new THREE.CanvasTexture(canvas);
    return tex;
  }, []);

  const iss = positions.find((p) => p.norad_id === 25544);
  return (
    <>
    <points
      ref={ref}
      onClick={(e) => {
        // A drag that ends over a dot is a rotation, not a selection.
        if (e.delta > 5) return;
        const id = pickDot(e, ref.current);
        if (id == null || !shownRef.current[id]) return;
        e.stopPropagation();
        onPick(shownRef.current[id]);
      }}
      onPointerMove={(e) => {
        const id = pickDot(e, ref.current);
        const p = id != null ? shownRef.current[id] ?? null : null;
        setHover((h) => (h?.norad_id === p?.norad_id ? h : p));
      }}
      onPointerOut={() => setHover(null)}
    >
      <bufferGeometry />
      <shaderMaterial
        vertexShader={DotShader.vertexShader}
        fragmentShader={DotShader.fragmentShader}
        uniforms={dotUniforms}
        vertexColors
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
    <SatelliteSwarm pos={posAttr} col={colAttr} prev={prevAttr} uniforms={dotUniforms} hideIndex={shown.findIndex((p) => p.norad_id === 25544)} />
    {iss && !issPrimary && <AlwaysIss lat={iss.lat} lng={iss.lng} altKm={iss.altitude_km} />}
    {hover && (
      <group position={latLngAltToVec3(hover.lat, hover.lng, hover.altitude_km)}>
        <Html center position={[0, 0.09, 0]} style={{ pointerEvents: "none" }}>
          <div className="whitespace-nowrap border border-line-strong bg-black/80 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink backdrop-blur">
            <div className="text-accent">{meta.get(hover.norad_id)?.name ?? `NORAD ${hover.norad_id}`}</div>
            <div className="mt-0.5 text-ink-3">
              {band(hover.altitude_km)} · {Math.round(hover.altitude_km).toLocaleString()} km · click to track
            </div>
          </div>
        </Html>
      </group>
    )}
    {showMesh && linePosAttr && (
      <lineSegments ref={linesRef}>
        <bufferGeometry />
        <lineBasicMaterial color={PALETTE.steel} transparent opacity={0.15} blending={THREE.AdditiveBlending} depthWrite={false} />
      </lineSegments>
    )}
    </>
  );
}

// Orbit path + glowing marker for each tracked satellite, propagated client-side.
function TrackedSatellite({ sat, isPrimary, offsetMin, userCoords, viewMode, onTelemetry }: {
  sat: TrackedSat; isPrimary: boolean; offsetMin: number; userCoords: {lat: number, lng: number} | null;
  viewMode: "orbit" | "sky" | "ride";
  onTelemetry?: (p: GeoPos) => void;
}) {
  const marker = useRef<THREE.Object3D>(null);
  const glow = useRef<THREE.Mesh>(null);
  const acc = useRef(99);
  const { line1, line2, color } = sat;

  // Ground track: where the satellite passes over the surface for the next ~95 min.
  const ground = useMemo(() => groundTrack(line1, line2, 95, 220), [line1, line2]);

  const orbitWidth = isPrimary ? 2.2 : 1.4;

  const { camera } = useThree();
  useFrame((_, delta) => {
    // Keep the model and halo a sensible size on screen: shrink them as the
    // camera closes in, so zooming never fills the view with one satellite.
    if (marker.current) {
      const k = THREE.MathUtils.clamp(camera.position.distanceTo(marker.current.position) * 0.32, 0.12, 1);
      marker.current.scale.setScalar(k);
      glow.current?.scale.setScalar(k);
    }
    acc.current += delta;
    if (acc.current < 0.2) return;
    acc.current = 0;

    // Every object — the ISS included — is propagated from its TLE, so the
    // time machine applies uniformly.
    const p: GeoPos | null = propagateTLE(line1, line2, new Date(Date.now() + offsetMin * 60000));

    if (p && marker.current) {
      const v = latLngAltToVec3(p.lat, p.lng, p.altKm);
      marker.current.position.set(v[0], v[1], v[2]);
      glow.current?.position.set(v[0], v[1], v[2]);
      if (isPrimary && onTelemetry) onTelemetry(p);
    }
  });

  return (
    <>
      {/* Full orbit, split into sunlit + eclipse arcs; only the primary gets shadows. */}
      {viewMode !== "sky" && (
        <OrbitPath
          line1={line1}
          line2={line2}
          color={color}
          shadowColor={isPrimary ? "#ff5c7a" : color}
          samples={isPrimary ? 360 : 160}
        />
      )}
      {/* ground track on the surface (hidden in sky view) */}
      {viewMode !== "sky" && isPrimary && ground.length > 1 && (
        <Line points={ground} color="#34d399" lineWidth={1.5} transparent opacity={0.6} dashed dashScale={50} />
      )}

      {/* Position anchor only (kept for the follow / scale logic); the
          satellite itself is drawn by its model, with no halo or reticle. */}
      <mesh ref={glow} visible={false}>
        <sphereGeometry args={[0.01, 4, 4]} />
        <meshBasicMaterial />
      </mesh>

      <group ref={marker as any}>
        {viewMode !== "sky" && isPrimary && (sat.norad === 25544 ? <ISSModel /> : (
          <ProceduralSatelliteModel purpose={sat.purpose} constellation={sat.constellation} name={sat.name} />
        ))}
      </group>
    </>
  );
}

// ── analytics ────────────────────────────────────────────────────────────────
function tally<T>(items: T[], key: (t: T) => string | null): [string, number][] {
  const m = new Map<string, number>();
  for (const it of items) { const k = key(it); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
const ALT_BINS = [
  ["< 400 km", 0, 400], ["400–550", 400, 550], ["550–700", 550, 700], ["700–1200", 700, 1200],
  ["1.2–2k", 1200, 2000], ["2–20k", 2000, 20000], ["20–36k", 20000, 36000], ["GEO+", 36000, 1e9],
] as const;
function Bars({ data, colorOf, onClick, active }: {
  data: [string, number][]; colorOf?: (k: string) => string; onClick?: (k: string) => void; active?: string | null;
}) {
  const max = Math.max(1, ...data.map((d) => d[1]));
  return (
    <div className="space-y-1.5">
      {data.map(([k, v]) => (
        <button key={k} onClick={() => onClick?.(k)} disabled={!onClick}
          className={`w-full text-left ${active === k ? "opacity-100" : active ? "opacity-40" : "opacity-100"}`}>
          <div className="flex items-center justify-between text-[10px] font-mono tracking-wide mb-0.5">
            <span className="flex items-center gap-1.5 text-ink-2 truncate">
              {colorOf && <span className="inline-block w-2 h-2 rounded-full" style={{ background: colorOf(k) }} />}{k}
            </span>
            <span className="text-ink-4">{v.toLocaleString()}</span>
          </div>
          <div className="h-1 bg-white/5"><div className="h-full transition-all" style={{ width: `${(v / max) * 100}%`, background: colorOf ? colorOf(k) : PALETTE.steel }} /></div>
        </button>
      ))}
    </div>
  );
}

// Fly the camera round to face a satellite that was just picked.
function FlyTo({ goal, enabled }: { goal: { v: THREE.Vector3; n: number } | null; enabled: boolean }) {
  const { camera, gl } = useThree();
  const flying = useRef(false);
  const target = useRef(new THREE.Vector3());
  useEffect(() => {
    if (!goal || !enabled) return;
    const dist = THREE.MathUtils.clamp(camera.position.length(), 3.6, 6.5);
    target.current.copy(goal.v).normalize().multiplyScalar(dist);
    flying.current = true;
    const stop = () => {
      flying.current = false;
    };
    gl.domElement.addEventListener("pointerdown", stop);
    gl.domElement.addEventListener("wheel", stop, { passive: true });
    return () => {
      gl.domElement.removeEventListener("pointerdown", stop);
      gl.domElement.removeEventListener("wheel", stop);
    };
  }, [goal, enabled, camera, gl]);
  useFrame((_, dt) => {
    if (!flying.current) return;
    camera.position.lerp(target.current, 1 - Math.exp(-dt * 2.6));
    camera.lookAt(0, 0, 0);
    if (camera.position.distanceTo(target.current) < 0.01) flying.current = false;
  });
  return null;
}

// Follow: keep the camera pointed at a moving satellite. Any drag ends it.
function Follow({ pos, active, onStop }: { pos: GeoPos | null; active: boolean; onStop: () => void }) {
  const { camera, gl } = useThree();
  const goal = useRef(new THREE.Vector3());
  useEffect(() => {
    if (!active) return;
    const stop = () => onStop();
    gl.domElement.addEventListener("pointerdown", stop);
    return () => gl.domElement.removeEventListener("pointerdown", stop);
  }, [active, gl, onStop]);
  useFrame((_, dt) => {
    if (!active || !pos) return;
    const dist = camera.position.length();
    goal.current.set(...latLngAltToVec3(pos.lat, pos.lng, pos.altKm)).normalize().multiplyScalar(dist);
    camera.position.lerp(goal.current, 1 - Math.exp(-dt * 1.8));
    camera.position.setLength(dist);
    camera.lookAt(0, 0, 0);
  });
  return null;
}

// One close approach at a time, rotating every few seconds. Replaces the old
// full-width scrolling red ticker; links to the full list on Intel.
function ConjunctionChip({ items }: { items: { sat_a_name: string; sat_b_name: string; miss_km: number; rel_speed_kms: number }[] }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (items.length < 2) return;
    const id = setInterval(() => setI((v) => (v + 1) % items.length), 4500);
    return () => clearInterval(id);
  }, [items.length]);
  if (items.length === 0) return null;
  const c = items[i % items.length];
  return (
    <Link
      href="/intel/conjunctions"
      className="absolute right-8 top-8 z-30 hidden max-w-[400px] border border-danger/40 min-[1400px]:block bg-black/60 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-2 backdrop-blur-md transition-colors hover:border-danger sm:right-8 sm:top-8"
    >
      <span key={i} className="block truncate rp-fade-in">
        <span className="text-danger">● Close pass </span>
        {c.sat_a_name} ↔ {c.sat_b_name} · {c.miss_km.toFixed(2)} km · {c.rel_speed_kms.toFixed(1)} km/s
      </span>
    </Link>
  );
}

// ── main ─────────────────────────────────────────────────────────────────────
export default function GlobalTracker() {
  const { positions, status, setOffset } = useTrackerStream();
  const meta = useMeta();
  const { ref, inView, armed } = useInView<HTMLDivElement>("0px");
  const [mode, setMode] = useState<ColorMode>("orbit");
  const [filter, setFilter] = useState<string | null>(null);
  const [trackedSats, setTrackedSats] = useState<TrackedSat[]>([]);
  const [primaryNorad, setPrimaryNorad] = useState<number | null>(null);
  const [telemetry, setTelemetry] = useState<GeoPos | null>(null);
  const trackedRef = useRef<TrackedSat[]>([]);
  trackedRef.current = trackedSats;
  // The panel + ride-along follow the "primary" target: the last one picked,
  // falling back to the first so removing the primary doesn't leave a gap.
  const primary = useMemo(
    () => trackedSats.find((s) => s.norad === primaryNorad) ?? trackedSats[0] ?? null,
    [trackedSats, primaryNorad],
  );
  const [query, setQuery] = useState("");
  const [showPanel, setShowPanel] = useState(false);
  const [showMesh, setShowMesh] = useState(false);
  const [showShells, setShowShells] = useState(true);
  const [viewMode, setViewMode] = useState<"orbit" | "sky" | "ride">("orbit");
  const conjunctions = useConjunctions();
  const [flyGoal, setFlyGoal] = useState<{ v: THREE.Vector3; n: number } | null>(null);
  const [follow, setFollow] = useState(false);
  // Zoom target: the tracked satellite's current position (scene units).
  const focusRef = useRef<THREE.Vector3 | null>(null);
  const stopFollow = useCallback(() => setFollow(false), []);
  const searchRef = useRef<HTMLInputElement>(null);
  // Ride-along has no target once the satellite is untracked — fall back to orbit.
  useEffect(() => {
    if (viewMode === "ride" && !primary) setViewMode("orbit");
  }, [viewMode, primary]);

  const [offsetMin, setOffsetMin] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { setOffset(offsetMin * 60); }, [offsetMin, setOffset]);
  const shownTime = useMemo(() => new Date(clock + offsetMin * 60000), [clock, offsetMin]);
  const sun = useMemo(() => sunDirection(shownTime), [shownTime]);
  const sunVec = useMemo(() => new THREE.Vector3(...sun), [sun]);

  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [userLocationName, setUserLocationName] = useState<string | null>(null);
  const [locLoading, setLocLoading] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [nearbySats, setNearbySats] = useState<{ norad_id: number; name: string; distance: number; lat: number; lng: number; alt: number, bearing: number, direction: string }[]>([]);

  const handleShareLocation = () => {
    if (!navigator.geolocation) {
      setLocError("GPS not supported");
      return;
    }
    setLocLoading(true);
    setLocError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setUserCoords({ lat, lng });
        setLocLoading(false);
        reportLocation(lat, lng);
        fetch(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json`)
          .then(res => res.json())
          .then(data => {
            if (data && data.address) {
              const name = data.address.village || data.address.town || data.address.city || data.address.county || data.display_name.split(',')[0];
              const state = data.address.state || data.address.country;
              setUserLocationName(`${name}, ${state}`);
            }
          })
          .catch(() => {});
      },
      (err) => {
        setLocError("Location access denied");
        setLocLoading(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  useEffect(() => {
    if (!userCoords || !positions.length) return;
    const userR = 6371;
    const userPhi = (90 - userCoords.lat) * (Math.PI / 180);
    const userTheta = (userCoords.lng + 180) * (Math.PI / 180);
    const userX = -(userR * Math.sin(userPhi) * Math.cos(userTheta));
    const userY = userR * Math.cos(userPhi);
    const userZ = userR * Math.sin(userPhi) * Math.sin(userTheta);

    const calculated = positions.map((p) => {
      const satR = 6371 + p.altitude_km;
      const satPhi = (90 - p.lat) * (Math.PI / 180);
      const satTheta = (p.lng + 180) * (Math.PI / 180);
      const satX = -(satR * Math.sin(satPhi) * Math.cos(satTheta));
      const satY = satR * Math.cos(satPhi);
      const satZ = satR * Math.sin(satPhi) * Math.sin(satTheta);

      const dx = satX - userX;
      const dy = satY - userY;
      const dz = satZ - userZ;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

      const bearing = getBearing(userCoords.lat, userCoords.lng, p.lat, p.lng);

      return {
        norad_id: p.norad_id,
        name: meta.get(p.norad_id)?.name ?? String(p.norad_id),
        distance: dist,
        lat: p.lat,
        lng: p.lng,
        alt: p.altitude_km,
        bearing,
        direction: getDirection(bearing),
      };
    });

    calculated.sort((a, b) => a.distance - b.distance);
    setNearbySats(calculated.slice(0, 8));
  }, [userCoords, positions]);

  // search index (name → norad/slug) built once from metadata
  const index = useMemo(
    () => Array.from(meta.entries()).map(([norad, m]) => ({ norad, name: m.name, slug: m.id })),
    [meta],
  );
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return index.filter((s) => s.name.toLowerCase().includes(q)).slice(0, 8);
  }, [query, index]);

  const track = useCallback(async (norad: number) => {
    const m = meta.get(norad);
    if (!m) return;
    // Already tracked? Just promote it to the primary target.
    if (trackedRef.current.some((s) => s.norad === norad)) {
      setPrimaryNorad(norad);
      setQuery("");
      return;
    }
    try {
      const r = await apiFetch(`/api/v1/satellites/${m.id}/tle`);
      if (!r.ok) return;
      const t = await r.json();
      if (t?.tle_line1 && t?.tle_line2) {
        setTrackedSats((prev) => {
          if (prev.some((s) => s.norad === norad)) return prev;
          const color = TRACK_COLORS[prev.length % TRACK_COLORS.length];
          const next: TrackedSat[] = [
            ...prev,
            { norad, name: m.name, slug: m.id, line1: t.tle_line1, line2: t.tle_line2, color, purpose: m.purpose, constellation: m.constellation },
          ];
          return next.slice(-6); // cap concurrent targets for clarity + perf
        });
        setPrimaryNorad(norad);
        setTelemetry(null);
        setQuery("");
      }
    } catch { /* ignore */ }
  }, [meta]);

  const fromUrl = useRef(false);
  useEffect(() => {
    if (fromUrl.current || meta.size === 0) return;
    fromUrl.current = true;
    const n = Number(new URLSearchParams(window.location.search).get("sat"));
    if (Number.isInteger(n) && n > 0) track(n);
  }, [meta, track]);
  useEffect(() => {
    if (!fromUrl.current) return;
    const url = new URL(window.location.href);
    if (primary) url.searchParams.set("sat", String(primary.norad));
    else url.searchParams.delete("sat");
    window.history.replaceState(null, "", url.toString());
  }, [primary]);

  useEffect(() => {
    if (!primary) setFollow(false);
  }, [primary]);

  const untrack = useCallback((norad: number) => {
    setTrackedSats((prev) => prev.filter((s) => s.norad !== norad));
    setPrimaryNorad((p) => (p === norad ? null : p));
    setTelemetry(null);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = document.activeElement?.tagName === "INPUT" || document.activeElement?.tagName === "TEXTAREA";
      if (e.key === "/" && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "Escape" && !e.defaultPrevented && primary && !typing) {
        untrack(primary.norad);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [primary, untrack]);

  useEffect(() => {
    focusRef.current = primary && telemetry ? new THREE.Vector3(...latLngAltToVec3(telemetry.lat, telemetry.lng, telemetry.altKm)) : null;
  }, [primary, telemetry]);

  const primaryPeriod = useMemo(() => {
    if (!primary) return null;
    const el = getOrbitalElements(primary.line1, primary.line2);
    return el?.period ?? null;
  }, [primary]);

  const regime = useMemo(() => tally(positions, (p) => band(p.altitude_km)), [positions]);
  const purpose = useMemo(() => tally(positions, (p) => meta.get(p.norad_id)?.purpose ?? null).slice(0, 8), [positions, meta]);
  const country = useMemo(() => tally(positions, (p) => meta.get(p.norad_id)?.owner ?? null).slice(0, 6), [positions, meta]);
  const altHist = useMemo(() => {
    const counts = ALT_BINS.map(([label]) => [label, 0] as [string, number]);
    for (const p of positions) { const idx = ALT_BINS.findIndex(([, lo, hi]) => p.altitude_km >= lo && p.altitude_km < hi); if (idx >= 0) counts[idx][1]++; }
    return counts;
  }, [positions]);
  const colorOfCat = (k: string) => mode === "orbit" ? BAND_COLORS[k] ?? DIM : mode === "purpose" ? PURPOSE_COLORS[k] ?? DIM : CONSTELLATION_COLORS[k] ?? DIM;
  const modeData = mode === "orbit" ? regime : mode === "purpose" ? purpose : tally(positions, (p) => meta.get(p.norad_id)?.constellation ?? null).slice(0, 8);

  return (
    <div className="relative h-[calc(100svh-4rem)] min-h-[560px] w-full overflow-hidden bg-black">
      {/* analytics sidebar */}
      {showPanel && (
        <aside className="absolute bottom-28 left-4 top-40 z-30 w-[min(310px,calc(100%-2rem))] space-y-6 overflow-y-auto border border-line-strong bg-void/85 p-4 backdrop-blur-md sm:left-6">
          <div className="flex items-center gap-2 text-xs font-mono">
            <span className={`inline-block w-2 h-2 rounded-full ${status === "live" ? "bg-success" : status === "connecting" ? "bg-warning" : "bg-danger"}`} />
            <span className="text-ink-2">{status === "live" ? `${positions.length.toLocaleString()} live` : status}</span>
          </div>

          {/* Tracked objects — multi-target shelf */}
          <div>
            <div className="text-[10px] tracking-[0.25em] uppercase text-ink-4 mb-2 flex justify-between items-center">
              <span>Tracked objects</span>
              <span className="text-ink-4 font-mono text-[9px]">{trackedSats.length}/6</span>
            </div>
            {trackedSats.length === 0 ? (
              <p className="text-[11px] text-ink-4 font-light leading-relaxed">
                Search a satellite to plot its orbit. Add up to six to compare.
              </p>
            ) : (
              <div className="space-y-1">
                {trackedSats.map((s) => {
                  const isPrimary = primary?.norad === s.norad;
                  return (
                    <div
                      key={s.norad}
                      className={`group flex items-center gap-2 border p-2 transition-colors ${isPrimary ? "border-white/25 bg-white/[0.04]" : "border-line bg-white/[0.01] hover:bg-white/[0.03]"}`}
                    >
                      <button
                        onClick={() => { setPrimaryNorad(s.norad); setTelemetry(null); }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        title="Make primary target"
                      >
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color, boxShadow: isPrimary ? `0 0 8px ${s.color}` : "none" }} />
                        <span className={`truncate text-[11px] ${isPrimary ? "text-white" : "text-ink-2"}`}>{s.name}</span>
                        {isPrimary && <span className="ml-auto shrink-0 font-mono text-[8px] uppercase tracking-widest text-accent">primary</span>}
                      </button>
                      <button
                        onClick={() => untrack(s.norad)}
                        className="shrink-0 px-1 text-ink-4 transition-colors hover:text-danger"
                        aria-label={`Stop tracking ${s.name}`}
                      >
                        ✕
                      </button>
                    </div>
                  );
                })}
                <button onClick={() => { setTrackedSats([]); setPrimaryNorad(null); setTelemetry(null); }}
                  className="w-full pt-1 text-right font-mono text-[9px] uppercase tracking-[0.18em] text-ink-4 hover:text-danger">
                  clear all
                </button>
              </div>
            )}
          </div>

          <div>
            <div className="text-[10px] tracking-[0.25em] uppercase text-ink-4 mb-2">Colour by</div>
            <div className="flex gap-px bg-white/10">
              {(["orbit", "purpose", "constellation"] as ColorMode[]).map((m) => (
                <button key={m} onClick={() => { setMode(m); setFilter(null); }}
                  className={`flex-1 text-[10px] tracking-[0.1em] uppercase py-1.5 ${mode === m ? "bg-white text-black" : "bg-surface text-ink-3 hover:text-white"}`}>{m}</button>
              ))}
            </div>
          </div>
          <div>
            <div className="text-[10px] tracking-[0.25em] uppercase text-ink-4 mb-2 flex justify-between">
              <span>{mode}</span>{filter && <button onClick={() => setFilter(null)} className="text-accent">clear</button>}
            </div>
            <Bars data={modeData} colorOf={colorOfCat} onClick={(k) => setFilter(filter === k ? null : k)} active={filter} />
          </div>
          <div><div className="text-[10px] tracking-[0.25em] uppercase text-ink-4 mb-2">Altitude distribution</div><Bars data={altHist} /></div>
          <div>
            <div className="text-[10px] tracking-[0.25em] uppercase text-ink-4 mb-2 flex justify-between">
              <span>Orbit shells (LEO / GEO)</span>
              <button onClick={() => setShowShells(!showShells)} className={`px-2 py-0.5 border ${showShells ? 'border-accent text-accent' : 'border-line-strong text-ink-3'}`}>
                {showShells ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>
          <div>
            <div className="text-[10px] tracking-[0.25em] uppercase text-ink-4 mb-2 flex justify-between">
              <span>Constellation Mesh</span>
              <button onClick={() => setShowMesh(!showMesh)} className={`px-2 py-0.5 border ${showMesh ? 'border-accent text-accent' : 'border-line-strong text-ink-3'}`}>
                {showMesh ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          {/* Geolocation Card */}
          <div className="border border-line bg-white/[0.015] p-4">
            <div className="text-[10px] tracking-[0.25em] uppercase text-ink-4 mb-2.5 flex justify-between items-center">
              <span>My Location</span>
              {userCoords && <span className="text-success font-mono text-[9px] uppercase">Active</span>}
            </div>
            
            {!userCoords ? (
              <div className="space-y-2">
                <p className="text-[11px] text-ink-3 font-light leading-relaxed">
                  Enable location access to show satellites passing near your coordinates in real time.
                </p>
                <button
                  onClick={handleShareLocation}
                  disabled={locLoading}
                  className="w-full text-center text-[10px] font-mono uppercase tracking-widest py-2 bg-white/[0.04] border border-line hover:bg-white/10 hover:border-white/30 text-white transition-colors"
                >
                  {locLoading ? "Accessing GPS..." : "Share My Location"}
                </button>
                {locError && <p className="text-[10px] text-danger font-mono">{locError}</p>}
                <p className="text-[10px] text-ink-4 font-mono">{LOCATION_NOTE}</p>
              </div>
            ) : (
              <div className="space-y-4 font-mono text-[10px] text-ink-2">

                <div className="flex justify-between border-b border-line pb-2">
                  <span>GPS COORDS:</span>
                  <div className="text-right">
                    <div className="text-white">{userCoords.lat.toFixed(3)}°N, {userCoords.lng.toFixed(3)}°E</div>
                    {userLocationName && <div className="text-[9px] text-emerald-400/80 mt-1">{userLocationName}</div>}
                  </div>
                </div>
                
                <div className="space-y-2">
                  <div className="text-[9px] tracking-wider text-ink-4 uppercase">Closest Overhead</div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                    {nearbySats.map((sat) => (
                      <button
                        key={sat.norad_id}
                        onClick={() => track(sat.norad_id)}
                        className="w-full text-left bg-white/[0.01] hover:bg-white/[0.04] border border-line p-2 flex justify-between items-center transition-colors group"
                      >
                        <div className="flex flex-col min-w-0 pr-2">
                          <span className="truncate text-ink-2 group-hover:text-accent transition-colors">{sat.name}</span>
                          <span className="text-[9px] text-ink-4 font-mono mt-0.5">{sat.direction} ({Math.round(sat.bearing)}°)</span>
                        </div>
                        <span className="text-success shrink-0 font-semibold">{Math.round(sat.distance).toLocaleString()} km</span>
                      </button>
                    ))}
                    {nearbySats.length === 0 && (
                      <div className="text-[10px] text-ink-4 italic">No satellites in range</div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* globe — first on mobile (the main view), sidebar drops below it */}
      <div ref={ref} className="absolute inset-0">
        {armed && (
          <WebGLGuard fallback={<WebGLFallback label="The live 3D tracker needs WebGL" />}>
          <Canvas
            camera={{ position: [0, 2, 7], fov: 45 }}
            dpr={[1, 1.5]}
            frameloop={inView ? "always" : "never"}
            raycaster={{ params: { Points: { threshold: 0.08 } } } as any}
          >
            <ambientLight intensity={0.16} />
            <directionalLight position={sun} intensity={2} />
            <Suspense fallback={<Html center>Loading globe…</Html>}>
              {viewMode !== "sky" && <Stars radius={90} depth={50} count={4000} factor={4} fade />}
              {viewMode === "sky" && <SkyObjects showLabels when={shownTime} />}
              {viewMode !== "sky" && (
                <Earth spin={false} sunDirection={sunVec} />
              )}
              {viewMode !== "sky" && <CountryLabels />}
              {viewMode !== "sky" && showShells && <OrbitShells />}
              {userCoords && <UserLocationMarker lat={userCoords.lat} lng={userCoords.lng} />}
              <SatelliteCloud issPrimary={primary?.norad === 25544} positions={positions} meta={meta} mode={mode} filter={filter} dim={trackedSats.length > 0} showMesh={showMesh} sun={sunVec} onPick={(p) => {
                  track(p.norad_id);
                  setFlyGoal({ v: new THREE.Vector3(...latLngAltToVec3(p.lat, p.lng, p.altitude_km)), n: Date.now() });
                }} />
              {trackedSats.map((s) => (
                <TrackedSatellite
                  key={s.norad}
                  sat={s}
                  isPrimary={primary?.norad === s.norad}
                  offsetMin={offsetMin}
                  userCoords={userCoords}
                  onTelemetry={primary?.norad === s.norad ? setTelemetry : undefined}
                  viewMode={viewMode}
                />
              ))}
              {primary && telemetry && viewMode !== "sky" && (
                <Footprint lat={telemetry.lat} lng={telemetry.lng} altKm={telemetry.altKm} color={primary.color} />
              )}
              <SkyCamera userCoords={userCoords} active={viewMode === "sky"} />
              {viewMode === "sky" && userCoords && <HorizonDome userCoords={userCoords} />}
              {primary && (
                <RideAlongCamera line1={primary.line1} line2={primary.line2} offsetMin={offsetMin} active={viewMode === "ride"} />
              )}
            </Suspense>
            <FlyTo goal={flyGoal} enabled={viewMode === "orbit" && !follow} />
            <Follow pos={telemetry} active={follow && viewMode === "orbit"} onStop={stopFollow} />
            <GlobeControls focus={focusRef} minDistance={2.003} maxDistance={20} autoRotate={trackedSats.length === 0 && viewMode === "orbit"} autoRotateSpeed={0.18} enabled={viewMode === "orbit"} />
          </Canvas>
          </WebGLGuard>
        )}

        {/* Floating view toggles — Sky View (needs your location) + Ride Along (needs a tracked satellite) */}
        <div className="absolute right-4 top-24 z-30 flex flex-wrap items-center justify-end gap-2 sm:right-8 sm:top-[7.5rem]">
          {primary && viewMode === "orbit" && (
            <button
              type="button"
              onClick={() => setFollow((f) => !f)}
              aria-pressed={follow}
              className={`border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] backdrop-blur ${follow ? "border-accent bg-accent/15 text-accent" : "border-line-strong bg-black/50 text-ink-2 hover:border-white/50 hover:text-white"}`}
            >
              {follow ? "◎ Following" : "◎ Follow"} {primary.name.replace(/ \(.*\)$/, "")}
            </button>
          )}
          {userCoords && (
            <button
              onClick={() => setViewMode(v => v === "sky" ? "orbit" : "sky")}
              className={`flex items-center gap-2 px-3 py-1.5 border text-[10px] font-mono uppercase tracking-[0.18em] transition-colors backdrop-blur-md ${viewMode === "sky" ? "bg-emerald-500/20 border-emerald-500 text-success shadow-emerald-500/20" : "bg-black/50 border-line-strong text-ink-2 hover:bg-white/10 hover:text-white hover:border-white/50"}`}
            >
              {viewMode === "sky" ? "Exit Sky View" : "🔭 Enter Sky View"}
            </button>
          )}
          {primary && (
            <button
              onClick={() => setViewMode(v => v === "ride" ? "orbit" : "ride")}
              className={`flex items-center gap-2 px-3 py-1.5 border text-[10px] font-mono uppercase tracking-[0.18em] transition-colors backdrop-blur-md ${viewMode === "ride" ? "bg-accent/15 border-accent text-accent shadow-accent/20" : "bg-black/50 border-line-strong text-ink-2 hover:bg-white/10 hover:text-white hover:border-white/50"}`}
            >
              {viewMode === "ride" ? "Exit Ride Along" : "🛰 Ride Along"}
            </button>
          )}
        </div>

        {/* search-to-track — sits below the stats toggle on mobile to avoid overlap */}
        <div className="absolute left-1/2 top-[8.5rem] z-30 w-[min(440px,calc(100%-2rem))] -translate-x-1/2 sm:top-8">
          <div className="relative">
            <input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="Track a satellite — ISS, Hubble, Starlink…  ( / )"
              className="w-full border border-line-strong bg-void/70 px-4 py-2.5 font-mono text-sm tracking-wide outline-none backdrop-blur-md placeholder:text-ink-4 focus:border-accent" />
            {results.length > 0 && (
              <ul className="absolute top-full mt-1 w-full bg-surface border border-line-strong max-h-72 overflow-y-auto z-10">
                {results.map((s) => (
                  <li key={s.norad}>
                    <button onClick={() => track(s.norad)} className="w-full text-left px-4 py-2 text-sm hover:bg-white/[0.06] hover:text-accent flex justify-between">
                      <span className="truncate">{s.name}</span><span className="text-ink-4 text-[11px] font-mono">{s.norad}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* tracked telemetry HUD — full panel for the primary target */}
        {primary && (
          primary.norad === 25544 ? (
            <ISSHub
              velocity={telemetry?.speedKmS ?? 7.66}
              altitude={telemetry?.altKm ?? 418.5}
              onClose={() => untrack(25544)}
            />
          ) : (
            <TelemetryPanel
              key={primary.norad}
              tracked={primary}
              telemetry={telemetry}
              userCoords={userCoords}
              offsetMin={offsetMin}
              onClose={() => untrack(primary.norad)}
            />
          )
        )}

        {/* layers toggle + orbit legend (tap a band to show only it) */}
        <div className="absolute left-4 top-24 z-30 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-2 sm:left-8 sm:top-[7.5rem]">
          <button
            type="button"
            onClick={() => setShowPanel((v) => !v)}
            aria-pressed={showPanel}
            className={`border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] backdrop-blur ${showPanel ? "border-accent bg-accent/15 text-accent" : "border-line-strong bg-black/50 text-ink-2 hover:border-white/50 hover:text-white"}`}
          >
            {showPanel ? "✕ Layers" : "☰ Layers & stats"}
          </button>
          {mode === "orbit" && (["LEO", "MEO", "GEO"] as const).map((b) => {
            const n = regime.find(([k]) => k === b)?.[1] ?? 0;
            const on = filter === b;
            const off = filter != null && !on;
            return (
              <button
                key={b}
                type="button"
                onClick={() => setFilter(on ? null : b)}
                aria-pressed={on}
                title={b === "LEO" ? "Low Earth orbit, below 2,000 km" : b === "MEO" ? "Medium Earth orbit, 2,000 to 30,000 km (GPS, Galileo)" : "Geostationary and beyond, 30,000 km and up"}
                className={`flex items-center gap-1.5 border px-2 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] backdrop-blur transition-opacity ${on ? "border-white/40 bg-white/10 text-white" : "border-line-strong bg-black/50 text-ink-2 hover:text-white"} ${off ? "opacity-40" : ""}`}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: BAND_COLORS[b], boxShadow: `0 0 8px ${BAND_COLORS[b]}` }} />
                {b}
                <span className="tabular-nums text-ink-3">{n.toLocaleString()}</span>
              </button>
            );
          })}
        </div>

        {/* time machine */}
        <TimeMachine offsetMin={offsetMin} setOffsetMin={setOffsetMin} shownTime={shownTime} orbitPeriodMin={primaryPeriod} />
      </div>

      {/* HUD chrome over the stage */}
      <HudFrame className="max-sm:hidden" />
      <div className="pointer-events-none absolute left-4 top-5 z-20 sm:left-8 sm:top-8">
        <p className="eyebrow">Live tracker · SGP4</p>
        <p className="mt-2 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-ink-2">
          <span className={`inline-block h-1.5 w-1.5 rounded-full ${status === "live" ? "bg-success" : status === "connecting" ? "bg-warning" : "bg-danger"}`} />
          {status === "live" ? `${positions.length.toLocaleString()} objects live` : status}
        </p>
      </div>
      <ConjunctionChip items={conjunctions} />
      <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 sm:inset-x-8 sm:bottom-6">
        <HudProvenance />
      </div>
    </div>
  );
}
