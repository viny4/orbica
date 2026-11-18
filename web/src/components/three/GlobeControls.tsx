"use client";

// Globe camera controls that behave like a map, not a 3D editor:
//   - drag (mouse or one finger): rotate, with a gentle glide (damping)
//   - trackpad two-finger swipe up/down, pinch, mouse wheel: smooth zoom
//     (eased toward a target distance instead of jumping per event)
//   - touch: one finger rotates, two-finger pinch zooms
// Rotation slows as you zoom in, so the surface moves at a steady pace under
// your finger. Auto-rotate pauses for a few seconds after any interaction.
//
// Tilt: far out you look straight at the globe; as you zoom in the camera
// pitches up toward the horizon (like Google Earth), so the ground spreads
// out below and satellites read in 3D above it. The pitch eases with zoom.
//
// captureScroll=false: a plain two-finger swipe scrolls the page instead
// (pinch and mouse wheel still zoom). Every globe currently uses the default.

import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, type ElementRef } from "react";
import * as THREE from "three";

type Props = {
  minDistance?: number;
  maxDistance?: number;
  autoRotate?: boolean;
  autoRotateSpeed?: number;
  enabled?: boolean;
  captureScroll?: boolean;
  /** Pitch toward the horizon when zoomed in (default on). */
  tilt?: boolean;
  /**
   * A point to zoom toward (e.g. the tracked satellite, in scene units).
   * Zooming in swings the camera onto it, and the tilt is held small enough
   * to keep it on screen.
   */
  focus?: React.MutableRefObject<THREE.Vector3 | null>;
  /**
   * false: only a pinch (ctrl+wheel) zooms; mouse wheels and two-finger
   * swipes scroll the page. For globes that sit in a scrolling page's hero.
   */
  zoomOnWheel?: boolean;
};

const EARTH_R = 2; // scene units (matches components/three/geo.ts)
const TILT_START = 6; // camera distance where tilting begins
const TILT_SHARE = 0.85; // fraction of the horizon angle to pitch by at closest zoom

const RESUME_AUTOROTATE_MS = 4000;
const _dir = new THREE.Vector3();
const _goal = new THREE.Vector3();

export function GlobeControls({
  minDistance = 2.8,
  maxDistance = 14,
  autoRotate = false,
  autoRotateSpeed = 0.3,
  enabled = true,
  captureScroll = true,
  tilt = true,
  focus,
  zoomOnWheel = true,
}: Props) {
  const controls = useRef<ElementRef<typeof OrbitControls>>(null);
  const { camera, gl } = useThree();
  const targetDist = useRef<number | null>(null);
  const lastInput = useRef(0);
  const pitch = useRef(0); // current tilt, eased toward its target each frame
  const baseNear = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const el = gl.domElement;
    const touched = () => {
      lastInput.current = performance.now();
    };
    const onWheel = (e: WheelEvent) => {
      // We handle every wheel event ourselves; OrbitControls' own wheel-zoom
      // (which made swipes jump the zoom) never sees it.
      e.stopImmediatePropagation();
      const lines = e.deltaMode === 1;
      const dy = lines ? e.deltaY * 16 : e.deltaY;
      const dx = lines ? e.deltaX * 16 : e.deltaX;
      const pinch = e.ctrlKey; // trackpad pinch arrives as a ctrl+wheel event
      // A classic mouse wheel: line mode, or large whole-pixel steps with no sideways motion.
      const mouseWheel = lines || (dx === 0 && Math.abs(dy) >= 50 && Number.isInteger(dy));
      if (!pinch && !mouseWheel && !captureScroll) return; // let the page scroll
      if (!pinch && !zoomOnWheel) return; // pinch-only globe: wheel/swipe scroll the page
      e.preventDefault();
      touched();
      // Zoom: pinch sends small deltas, swipes and wheels larger ones; clamp
      // each event so a fast flick can't jump the whole range at once.
      // Scale the height above the ground, not the distance to the centre, so
      // each step feels the same from orbit down to a few km up.
      const base = targetDist.current ?? camera.position.length();
      const step = THREE.MathUtils.clamp(dy, -80, 80) * (pinch ? 0.012 : 0.0028);
      const alt = Math.max(base - EARTH_R, 1e-4) * Math.exp(step);
      targetDist.current = THREE.MathUtils.clamp(EARTH_R + alt, minDistance, maxDistance);
    };
    el.addEventListener("wheel", onWheel, { passive: false, capture: true });
    el.addEventListener("pointerdown", touched);
    return () => {
      el.removeEventListener("wheel", onWheel, { capture: true });
      el.removeEventListener("pointerdown", touched);
    };
  }, [gl, camera, enabled, captureScroll, minDistance, maxDistance, zoomOnWheel]);

  useFrame((_, dt) => {
    const c = controls.current;
    if (!c) return;
    const dist = camera.position.length();

    // Slower when close, faster when far: the drag feels the same at any zoom.
    c.rotateSpeed = THREE.MathUtils.clamp(0.36 * (dist - EARTH_R), 0.0015, 0.85);

    // Near the ground the default near plane (0.1 = ~320 km) would slice the
    // surface away; pull it in with the altitude.
    if (camera instanceof THREE.PerspectiveCamera) {
      if (baseNear.current == null) baseNear.current = camera.near;
      const near = THREE.MathUtils.clamp((dist - EARTH_R) * 0.25, 0.0005, baseNear.current);
      if (Math.abs(near - camera.near) > camera.near * 0.05) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
    }

    // Smooth zoom toward the target distance.
    if (targetDist.current != null) {
      const next = THREE.MathUtils.lerp(dist, targetDist.current, 1 - Math.exp(-dt * 8));
      const f = focus?.current;
      if (f && next < dist) {
        // Zooming in on a target: turn toward it in proportion to the zoom step.
        _dir.copy(camera.position).normalize();
        _goal.copy(f).normalize();
        _dir.lerp(_goal, Math.min(1, (dist - next) * 2.2)).normalize();
        camera.position.copy(_dir.multiplyScalar(next));
        camera.lookAt(0, 0, 0);
      } else {
        camera.position.setLength(next);
      }
      if (Math.abs(next - targetDist.current) < 0.002) targetDist.current = null;
    }

    c.autoRotate = autoRotate && performance.now() - lastInput.current > RESUME_AUTOROTATE_MS;

    // Tilt. OrbitControls re-aims the camera at the globe's centre every
    // frame (it runs before this), so pitching here never accumulates.
    if (tilt) {
      const d = camera.position.length();
      const zoomIn = THREE.MathUtils.smoothstep(TILT_START - d, 0, TILT_START - minDistance);
      // Never pitch past the horizon: the horizon sits asin(R/d) from the centre.
      let goal = zoomIn * Math.asin(Math.min(1, EARTH_R / d)) * TILT_SHARE;
      // With a focus target, keep it on screen: it sits near the view centre
      // before tilting, so pitch at most ~60% of half the field of view.
      if (focus?.current && camera instanceof THREE.PerspectiveCamera) {
        goal = Math.min(goal, THREE.MathUtils.degToRad(camera.fov / 2) * 0.6);
      }
      pitch.current = THREE.MathUtils.lerp(pitch.current, goal, 1 - Math.exp(-dt * 6));
      if (pitch.current > 1e-4) camera.rotateX(pitch.current);
    }
  });

  return (
    <OrbitControls
      ref={controls}
      enabled={enabled}
      enablePan={false}
      enableDamping
      dampingFactor={0.08}
      minDistance={minDistance}
      maxDistance={maxDistance}
      autoRotateSpeed={autoRotateSpeed}
      zoomSpeed={0.7}
      touches={{ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE }}
    />
  );
}
