"use client";

// The real ISS (Orbica's detailed station model) as the map icon when the
// ISS is selected. Seen from above with a slight tilt; the marker rotates the
// whole canvas to the direction of flight. Loaded only when needed.

import { Canvas } from "@react-three/fiber";
import ISSModel from "@/components/three/ISSModel";

export default function IssIcon() {
  return (
    <Canvas
      camera={{ position: [0, 0.55, 0.16], fov: 34 }}
      gl={{ alpha: true, antialias: true }}
      dpr={[1, 2]}
      style={{ width: "100%", height: "100%", pointerEvents: "none" }}
      onCreated={({ camera }) => camera.lookAt(0, 0, 0)}
    >
      <ambientLight intensity={0.9} />
      <directionalLight position={[2, 4, 3]} intensity={2.4} />
      <ISSModel spin={false} />
    </Canvas>
  );
}
