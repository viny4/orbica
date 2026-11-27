"use client";

import { useMemo, useRef, useState, useEffect } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { EARTH_R, EARTH_ROTATION_Y } from "./geo";
import { EarthTiles } from "./EarthTiles";

// Textured, slowly-rotating Earth. Textures live in /public/textures.
const AtmosphereShader = {
  vertexShader: `
    varying vec3 vNormal;
    varying vec3 vWorldPos;
    void main() {
      vNormal = normalize(normalMatrix * normal);
      vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    varying vec3 vNormal;
    varying vec3 vWorldPos;
    uniform vec3 uSunDir;
    uniform float uTime;
    void main() {
      float ndv = max(dot(vNormal, vec3(0.0, 0.0, 1.0)), 0.0);
      // Rim-only glow so the atmosphere rims the limb instead of washing over the globe.
      float rim = pow(1.0 - ndv, 3.0);
      // Brighter on the sunlit limb.
      float sunDot = dot(normalize(vWorldPos), uSunDir);
      float day = smoothstep(-0.25, 0.45, sunDot);
      // Sunset band: a warm glow where day turns to night.
      float dusk = exp(-pow(sunDot * 4.0, 2.0));
      vec3 sky = mix(vec3(0.10, 0.18, 0.45), vec3(0.35, 0.62, 1.0), day);
      vec3 col = sky + vec3(1.0, 0.45, 0.25) * dusk * 0.55;
      float strength = 0.5 + 1.25 * day + 0.5 * dusk;
      gl_FragColor = vec4(col, 1.0) * rim * strength;
    }
  `,
  uniforms: {
    uSunDir: { value: new THREE.Vector3() },
    uTime: { value: 0 },
  },
};

const HAZE_FRAG = `
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  uniform vec3 uSunDir;
  void main() {
    float ndv = max(dot(vNormal, vec3(0.0, 0.0, 1.0)), 0.0);
    float rim = pow(1.0 - ndv, 4.0);
    float day = smoothstep(-0.2, 0.5, dot(normalize(vWorldPos), uSunDir));
    gl_FragColor = vec4(vec3(0.3, 0.58, 1.0) * rim * (0.15 + 0.85 * day) * 0.9, 1.0);
  }
`;

const CloudShader = {
  vertexShader: `
    varying vec2 vUv;
    varying vec3 vWorldNormal;
    void main() {
      vUv = uv;
      vWorldNormal = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    varying vec2 vUv;
    varying vec3 vWorldNormal;
    uniform sampler2D uCloudMap;
    uniform float uTime;
    uniform vec3 uSunDir;
    uniform float uFade;
    void main() {
      // Animate clouds slowly
      vec2 uv = vUv + vec2(uTime * 0.00008, 0.0);
      float cloud = texture2D(uCloudMap, uv).r;
      // Soft coverage: thin cloud stays translucent so land still reads.
      float alpha = smoothstep(0.18, 0.85, cloud);
      // Lit by the Sun: bright on the day side, gone at night, a little
      // grey-blue in the shaded part near the terminator.
      float sunDot = dot(normalize(vWorldNormal), normalize(uSunDir));
      float lit = smoothstep(-0.12, 0.35, sunDot);
      vec3 col = mix(vec3(0.62, 0.68, 0.78), vec3(1.0), smoothstep(0.0, 0.5, sunDot));
      gl_FragColor = vec4(col, alpha * 0.72 * lit * uFade);
    }
  `,
  uniforms: {
    uCloudMap: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3() },
    uFade: { value: 1 },
  },
  transparent: true,
  depthWrite: false,
};

const NightLightsShader = {
  vertexShader: `
    varying vec2 vUv;
    varying vec3 vWorldNormal;
    void main() {
      vUv = uv;
      vWorldNormal = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    varying vec2 vUv;
    varying vec3 vWorldNormal;
    uniform sampler2D uNightMap;
    uniform vec3 uSunDir;
    uniform float uFade;
    void main() {
      // Only show city lights on the night side (world-space sun comparison).
      float sunDot = dot(normalize(vWorldNormal), normalize(uSunDir));
      float night = smoothstep(-0.05, 0.35, -sunDot);
      vec3 lights = texture2D(uNightMap, vUv).rgb;
      lights *= vec3(1.15, 0.95, 0.72);
      gl_FragColor = vec4(lights, night * uFade);
    }
  `,
  uniforms: {
    uNightMap: { value: null as THREE.Texture | null },
    uSunDir: { value: new THREE.Vector3() },
    uFade: { value: 1 },
  },
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
};

// Cache loaded textures at module scope so toggling Sky View (which unmounts the
// globe) doesn't re-download them.
type EarthTextures = {
  day: THREE.Texture | null;
  normal: THREE.Texture | null;
  specular: THREE.Texture | null;
  night: THREE.Texture | null;
  clouds: THREE.Texture | null;
};
// Lat/long lines every 30°, just above the surface.
function Graticule() {
  const geom = useMemo(() => {
    const pts: number[] = [];
    const r = EARTH_R * 1.002;
    const v = (lat: number, lng: number) => {
      const phi = ((90 - lat) * Math.PI) / 180;
      const th = ((lng + 180) * Math.PI) / 180;
      return [-(r * Math.sin(phi) * Math.cos(th)), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th)];
    };
    for (let lat = -60; lat <= 60; lat += 30)
      for (let lng = -180; lng < 180; lng += 3) pts.push(...v(lat, lng), ...v(lat, lng + 3));
    for (let lng = -180; lng < 180; lng += 30)
      for (let lat = -87; lat < 87; lat += 3) pts.push(...v(lat, lng), ...v(lat + 3, lng));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, []);
  return (
    <lineSegments geometry={geom}>
      <lineBasicMaterial color="#9fb8d8" transparent opacity={0.07} depthWrite={false} />
    </lineSegments>
  );
}

let earthTextureCache: EarthTextures | null = null;
let earthTexturePromise: Promise<EarthTextures> | null = null;

function loadEarthTextures(): Promise<EarthTextures> {
  if (earthTextureCache) return Promise.resolve(earthTextureCache);
  if (earthTexturePromise) return earthTexturePromise;
  const loader = new THREE.TextureLoader();
  // Bump when the texture assets are replaced so browsers pick up the new files.
  // v3 (2026-11): Solar System Scope set, 3840x1920, CC BY 4.0 (credited in the footer).
  const TEX_VERSION = "3";
  const load = (path: string, color = true) =>
    new Promise<THREE.Texture | null>((resolve) => {
      loader.load(
        `${path}?v=${TEX_VERSION}`,
        (tex) => {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.anisotropy = 8;
          if (color) tex.colorSpace = THREE.SRGBColorSpace;
          resolve(tex);
        },
        undefined,
        () => resolve(null), // optional layers (night/clouds) may not ship
      );
    });
  earthTexturePromise = Promise.all([
    load("/textures/earth_day.jpg"),
    load("/textures/earth_normal.jpg", false),
    load("/textures/earth_specular.jpg", false),
    load("/textures/earth_night.jpg"),
    load("/textures/earth_clouds.jpg"),
  ]).then(([day, normal, specular, night, clouds]) => {
    earthTextureCache = { day, normal, specular, night, clouds };
    return earthTextureCache;
  });
  return earthTexturePromise;
}

interface EarthProps {
  spin?: boolean;
  showClouds?: boolean;
  showNightLights?: boolean;
  showAtmosphere?: boolean;
  sunDirection?: THREE.Vector3;
  /** Stream sharp satellite tiles when zoomed in (default on). */
  detailTiles?: boolean;
}

export function Earth({ 
  spin = true, 
  showClouds = true,
  showNightLights = true,
  showAtmosphere = true,
  sunDirection = new THREE.Vector3(1, 0, 0),
  detailTiles = true,
}: EarthProps) {
  const ref = useRef<THREE.Group>(null);
  const { clock, camera } = useThree();
  const [textures, setTextures] = useState<EarthTextures>(() => earthTextureCache ?? {
    day: null, normal: null, specular: null, night: null, clouds: null,
  });

  useEffect(() => {
    let alive = true;
    loadEarthTextures().then((t) => { if (alive) setTextures(t); });
    return () => { alive = false; };
  }, []);

  useFrame((_, delta) => {
    if (spin && ref.current) {
      ref.current.rotation.y += delta * 0.02;
    }
    // Update shader uniforms
    AtmosphereShader.uniforms.uTime.value = clock.getElapsedTime();
    AtmosphereShader.uniforms.uSunDir.value.copy(sunDirection).normalize();
    CloudShader.uniforms.uTime.value = clock.getElapsedTime();
    CloudShader.uniforms.uSunDir.value.copy(sunDirection).normalize();
    // Clouds are a blurry 4K layer: fade them out as you zoom down to the sharp tiles.
    const alt = camera.position.length() - EARTH_R;
    CloudShader.uniforms.uFade.value = THREE.MathUtils.smoothstep(alt, 0.08, 0.35);
    // The city lights are a 500 m/px glow: thin them out up close so they
    // don't smear over the sharp ground tiles.
    NightLightsShader.uniforms.uFade.value = 0.35 + 0.65 * THREE.MathUtils.smoothstep(alt, 0.04, 0.4);
    NightLightsShader.uniforms.uSunDir.value.copy(sunDirection).normalize();
  });

  const { day, normal, specular, night, clouds } = textures;

  // Bind the optional maps into the shared shader uniforms once they load.
  useEffect(() => {
    NightLightsShader.uniforms.uNightMap.value = night;
    CloudShader.uniforms.uCloudMap.value = clouds;
  }, [night, clouds]);

  return (
    <group ref={ref} rotation={[0, EARTH_ROTATION_Y, 0]}>
      {/* Main Earth surface with day texture */}
      {day && (
        <mesh>
          <sphereGeometry args={[EARTH_R, 128, 128]} />
          <meshPhongMaterial
            map={day}
            normalMap={normal}
            specularMap={specular}
            specular={new THREE.Color("#33506f")}
            shininess={42}
          />
        </mesh>
      )}

      {/* Sharp streamed imagery when zoomed in */}
      {detailTiles && <EarthTiles earthRef={ref} />}

      {/* Night lights on dark side */}
      {showNightLights && night && (
        <mesh scale={1.001}>
          <sphereGeometry args={[EARTH_R, 128, 128]} />
          <shaderMaterial
            vertexShader={NightLightsShader.vertexShader}
            fragmentShader={NightLightsShader.fragmentShader}
            uniforms={NightLightsShader.uniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      )}

      {/* Blue haze thickening toward the limb on the day side */}
      {showAtmosphere && (
        <mesh scale={1.004}>
          <sphereGeometry args={[EARTH_R, 96, 96]} />
          <shaderMaterial
            vertexShader={AtmosphereShader.vertexShader}
            fragmentShader={HAZE_FRAG}
            uniforms={AtmosphereShader.uniforms}
            blending={THREE.AdditiveBlending}
            transparent
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Cloud layer */}
      {showClouds && clouds && (
        <mesh scale={1.012}>
          <sphereGeometry args={[EARTH_R, 48, 48]} />
          <shaderMaterial
            vertexShader={CloudShader.vertexShader}
            fragmentShader={CloudShader.fragmentShader}
            uniforms={CloudShader.uniforms}
            transparent
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Faint graticule: parallels and meridians every 30°. The old triangle
          wireframe drew diagonal "X" marks across the whole globe. */}
      <Graticule />

      {/* Upgraded atmosphere glow with sun interaction */}
      {showAtmosphere && (
        <mesh scale={1.12}>
          <sphereGeometry args={[EARTH_R, 48, 48]} />
          <shaderMaterial
            vertexShader={AtmosphereShader.vertexShader}
            fragmentShader={AtmosphereShader.fragmentShader}
            uniforms={AtmosphereShader.uniforms}
            blending={THREE.AdditiveBlending}
            side={THREE.FrontSide}
            transparent
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}
