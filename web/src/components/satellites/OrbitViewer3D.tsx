"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Line, Html, Stars } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState, Suspense } from "react";
import * as THREE from "three";
import { Earth } from "@/components/three/Earth";
import { latLngAltToVec3, orbitPath, propagateTLE, sunDirection, type GeoPos } from "@/components/three/geo";
import { useInView } from "@/components/three/useInView";
import { Footprint } from "@/components/three/Footprint";
import { PALETTE } from "@/lib/palette";
import { SatDetailsPanel } from "./SatDetailsPanel";
import ISSModel from "@/components/three/ISSModel";
import { GlobeControls } from "@/components/three/GlobeControls";

interface Props {
  name: string;
  line1: string;
  line2: string;
}

function SatelliteMarker({
  name,
  line1,
  line2,
  onPos,
  worldPos,
  interactive = false,
  locked = false,
  onLock,
  model,
}: Props & {
  onPos: (p: GeoPos) => void;
  worldPos: React.MutableRefObject<THREE.Vector3>;
  interactive?: boolean;
  locked?: boolean;
  onLock?: () => void;
  /** "iss": draw the real station model instead of a dot. */
  model?: "iss";
}) {
  const group = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const glow = useRef<THREE.Mesh>(null);
  const acc = useRef(99);
  const [hover, setHover] = useState(false);

  // Re-propagate a few times a second via the R3F loop, so it naturally
  // pauses whenever the canvas render loop is stopped (off-screen / hidden).
  useFrame(({ clock }, delta) => {
    acc.current += delta;
    if (acc.current >= 0.3) {
      acc.current = 0;
      const p = propagateTLE(line1, line2, new Date());
      if (p && group.current) {
        const [x, y, z] = latLngAltToVec3(p.lat, p.lng, p.altKm);
        group.current.position.set(x, y, z);
        worldPos.current.set(x, y, z);
        onPos(p);
        // Fly like the real station: modules along the direction of travel
        // (z), top away from Earth (y), solar truss across the track (x).
        if (body.current) {
          const ahead = propagateTLE(line1, line2, new Date(Date.now() + 10_000));
          if (ahead) {
            const up = new THREE.Vector3(x, y, z).normalize();
            const fwd = new THREE.Vector3(...latLngAltToVec3(ahead.lat, ahead.lng, ahead.altKm)).sub(new THREE.Vector3(x, y, z));
            fwd.sub(up.clone().multiplyScalar(fwd.dot(up))).normalize();
            const side = new THREE.Vector3().crossVectors(up, fwd).normalize();
            body.current.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, fwd));
          }
        }
      }
    }
    // Hover swells the glow.
    if (glow.current) glow.current.scale.setScalar(hover && !locked ? 1.6 : 1 + 0.15 * Math.sin(clock.elapsedTime * 3));
  });
  useEffect(() => {
    if (!interactive) return;
    document.body.style.cursor = hover && !locked ? "pointer" : "";
    return () => {
      document.body.style.cursor = "";
    };
  }, [hover, locked, interactive]);

  const short = name.replace(/ \(.*\)$/, "");

  return (
    <group ref={group}>
      {model === "iss" ? (
        // Real station model, exaggerated in size so it reads on a globe
        // (true span ~109 m would be sub-pixel).
        <group ref={body} scale={0.85}>
          <ISSModel spin={false} />
        </group>
      ) : (
        <mesh>
          <sphereGeometry args={[0.035, 16, 16]} />
          <meshBasicMaterial color={PALETTE.coral} />
        </mesh>
      )}
      <mesh ref={glow}>
        <sphereGeometry args={[model === "iss" ? 0.09 : 0.07, 16, 16]} />
        <meshBasicMaterial color={PALETTE.coral} transparent opacity={model === "iss" ? 0.12 : 0.25} depthWrite={false} />
      </mesh>
      {interactive && (
        // Invisible, generous hit area: the visible dot is only a few pixels.
        <mesh
          onClick={(e) => {
            e.stopPropagation();
            onLock?.();
          }}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHover(true);
          }}
          onPointerOut={() => setHover(false)}
        >
          <sphereGeometry args={[model === "iss" ? 0.24 : 0.16, 12, 12]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
      {interactive && hover && !locked && (
        <Html position={[0, model === "iss" ? 0.34 : 0.2, 0]} center style={{ pointerEvents: "none" }}>
          <div className="whitespace-nowrap border border-accent/60 bg-black/70 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.2em] text-accent backdrop-blur">
            {`Click for details · ${short}`}
          </div>
        </Html>
      )}
    </group>
  );
}

/** Fly the camera out along the satellite's direction (on expand, and closer on lock-on); any drag ends the flight. */
function CameraFly({ active, distance, target }: { active: boolean; distance: number; target: React.MutableRefObject<THREE.Vector3> }) {
  const { camera, gl } = useThree();
  const flying = useRef(false);
  const goal = useRef(new THREE.Vector3());
  useEffect(() => {
    if (!active) return;
    goal.current.copy(target.current).normalize().multiplyScalar(distance);
    flying.current = goal.current.lengthSq() > 0;
    const stop = () => {
      flying.current = false;
    };
    gl.domElement.addEventListener("pointerdown", stop);
    gl.domElement.addEventListener("wheel", stop, { passive: true });
    return () => {
      gl.domElement.removeEventListener("pointerdown", stop);
      gl.domElement.removeEventListener("wheel", stop);
    };
  }, [active, distance, target, gl]);
  useFrame((_, dt) => {
    if (!flying.current) return;
    camera.position.lerp(goal.current, 1 - Math.exp(-dt * 2.4));
    camera.lookAt(0, 0, 0);
    if (camera.position.distanceTo(goal.current) < 0.01) flying.current = false;
  });
  return null;
}

function OrbitLine({ line1, line2 }: { line1: string; line2: string }) {
  const pts = useMemo(() => orbitPath(line1, line2, 200), [line1, line2]);
  if (pts.length < 2) return null;
  return <Line points={pts} color={PALETTE.steel} lineWidth={1.5} transparent opacity={0.7} />;
}

export default function OrbitViewer3D({
  name,
  line1,
  line2,
  fill = false,
  details = false,
  onRequestExpand,
  detailsHref,
}: Props & {
  fill?: boolean;
  /** Click the satellite to lock on and open its details (ISS page). */
  details?: boolean;
  /** Called when the satellite is clicked in the small view, to expand first. */
  onRequestExpand?: () => void;
  /** Full details page linked from the popup. */
  detailsHref?: string;
}) {
  const [pos, setPos] = useState<GeoPos | null>(null);
  const [locked, setLocked] = useState(false);
  const satWorld = useRef(new THREE.Vector3());
  const satFocus = useRef<THREE.Vector3 | null>(satWorld.current);
  // Light the globe from the real Sun (refreshed each minute), so day, night
  // and city lights match the satellite's actual position and the details panel.
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    const id = setInterval(() => setMinute(Math.floor(Date.now() / 60_000)), 60_000);
    return () => clearInterval(id);
  }, []);
  const sun = useMemo(() => new THREE.Vector3(...sunDirection(new Date(minute * 60_000))), [minute]);
  const lock = () => {
    if (!fill) onRequestExpand?.();
    setLocked(true);
  };
  // Leaving the expanded view releases the lock.
  useEffect(() => {
    if (!fill) setLocked(false);
  }, [fill]);
  const { ref, inView, armed } = useInView<HTMLDivElement>();

  return (
    <div
      ref={ref}
      className={`relative w-full overflow-hidden border border-line bg-black ${fill ? "h-full" : "aspect-square"}`}
    >
      {armed ? (
        <Canvas camera={{ position: [0, 1.5, 6], fov: 45 }} dpr={[1, 1.5]} frameloop={inView ? "always" : "never"} resize={{ debounce: 0 }}>
          <ambientLight intensity={0.35} />
          <directionalLight position={sun.clone().multiplyScalar(0.1)} intensity={1.8} />
          <Suspense fallback={<Html center>Loading globe…</Html>}>
            <Stars radius={80} depth={40} count={2000} factor={3} fade />
            <Earth spin={false} sunDirection={sun} />
            <OrbitLine line1={line1} line2={line2} />
            <SatelliteMarker name={name} line1={line1} line2={line2} onPos={setPos} worldPos={satWorld} interactive={details} locked={locked} onLock={lock} model={details && /^ISS\b/.test(name) ? "iss" : undefined} />
            {pos && (
              <Footprint
                lat={pos.lat}
                lng={pos.lng}
                altKm={pos.altKm}
                color={PALETTE.coral}
              />
            )}
          </Suspense>
          <CameraFly active={details && (fill || locked)} distance={locked ? 4.4 : 6} target={satWorld} />
          <GlobeControls focus={locked ? satFocus : undefined} minDistance={2.35} maxDistance={14} autoRotate={!locked} autoRotateSpeed={0.3} />
        </Canvas>
      ) : (
        <div className="absolute inset-0 grid place-items-center text-ink-4 text-xs tracking-[0.2em] uppercase">
          Live orbit
        </div>
      )}

      <div className="absolute bottom-3 left-3 border border-line bg-black/60 px-3 py-2 font-mono text-xs backdrop-blur">
        <div className="text-accent font-semibold mb-1">{name}</div>
        {pos ? (
          <div className="space-y-0.5 text-ink-2">
            <div>lat {pos.lat.toFixed(2)}°  lng {pos.lng.toFixed(2)}°</div>
            <div>alt {pos.altKm.toFixed(0)} km</div>
            <div>vel {pos.speedKmS.toFixed(2)} km/s</div>
          </div>
        ) : (
          <div className="text-ink-4">propagating…</div>
        )}
      </div>
      <div className="absolute bottom-3 right-3 text-[10px] text-ink-4 font-mono">
        {details && !locked ? "click the satellite to lock on · drag to rotate" : "live SGP4 · drag to rotate"}
      </div>

      {details && locked && fill && (
        <SatDetailsPanel name={name} line1={line1} line2={line2} pos={pos} onClose={() => setLocked(false)} detailsHref={detailsHref} />
      )}
    </div>
  );
}
