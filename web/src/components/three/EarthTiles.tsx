"use client";

// Close-zoom satellite imagery, streamed as map tiles (like Google Earth).
//
// The base globe is one 3840x1920 picture (~10 km per pixel), which blurs as
// you zoom in. This layer finds the spot the camera is looking at, works out
// which zoom level of standard Web-Mercator tiles matches the screen's detail,
// and drapes a 7x7 grid of those tiles (plus two coarser 7x7 grids under it
// that reach out to the horizon when the camera tilts) onto the sphere.
// Far out (zoom level below MIN_Z) it does nothing and loads nothing.
//
// Imagery: Esri World Imagery (no key needed). Credited in SiteFooter.

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { EARTH_R } from "./geo";

const tileUrl = (z: number, x: number, y: number) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

const MIN_Z = 6; // base texture is about zoom level 4; below 6 tiles add little
const MAX_Z = 17; // float32 vertex precision starts to jitter beyond this
const RADIUS = 3; // tiles each side of the centre tile → 7x7 per level
const SEG = 16; // grid segments per tile edge (keeps the patch on the curve)
const CACHE_MAX = 300; // textures kept on the GPU (~256 KB each)
const SETTLE_MS = 150; // wait for the view to settle before swapping tiles
const MAX_LAT = 85.05112878; // Web Mercator limit

interface TileSpec {
  key: string;
  z: number;
  x: number;
  y: number;
}

// ── Texture cache (module scope: survives remounts) ─────────────────────────
type Entry = { tex: THREE.Texture | null; promise: Promise<THREE.Texture | null> };
const cache = new Map<string, Entry>();
const loader = new THREE.TextureLoader();

function loadTile(t: TileSpec, anisotropy: number): Promise<THREE.Texture | null> {
  const hit = cache.get(t.key);
  if (hit) {
    cache.delete(t.key); // refresh LRU position
    cache.set(t.key, hit);
    return hit.promise;
  }
  const entry: Entry = { tex: null, promise: Promise.resolve(null) };
  entry.promise = new Promise((resolve) => {
    loader.load(
      tileUrl(t.z, t.x, t.y),
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = anisotropy;
        entry.tex = tex;
        resolve(tex);
      },
      undefined,
      () => {
        cache.delete(t.key); // allow a retry later
        resolve(null);
      },
    );
  });
  cache.set(t.key, entry);
  return entry.promise;
}

function evict(keep: Set<string>) {
  for (const [key, entry] of cache) {
    if (cache.size <= CACHE_MAX) break;
    if (keep.has(key) || !entry.tex) continue;
    entry.tex.dispose();
    cache.delete(key);
  }
}

// ── Geometry: one Mercator tile as a curved patch on the sphere ─────────────
// Same layout as three's SphereGeometry (and geo.ts latLngAltToVec3), so the
// tiles line up with the base texture and every marker on the globe.
function tileGeometry(z: number, x: number, y: number, r: number) {
  const n = 2 ** z;
  const count = (SEG + 1) * (SEG + 1);
  const pos = new Float32Array(count * 3);
  const nrm = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let k = 0;
  for (let j = 0; j <= SEG; j++) {
    const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + j / SEG)) / n)));
    const phi = Math.PI / 2 - lat;
    for (let i = 0; i <= SEG; i++) {
      const theta = ((x + i / SEG) / n) * Math.PI * 2;
      const nx = -Math.sin(phi) * Math.cos(theta);
      const ny = Math.cos(phi);
      const nz = Math.sin(phi) * Math.sin(theta);
      pos.set([nx * r, ny * r, nz * r], k * 3);
      nrm.set([nx, ny, nz], k * 3);
      uv.set([i / SEG, 1 - j / SEG], k * 2);
      k++;
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < SEG; j++) {
    for (let i = 0; i < SEG; i++) {
      const a = j * (SEG + 1) + i + 1;
      const b = j * (SEG + 1) + i;
      const c = (j + 1) * (SEG + 1) + i;
      const d = (j + 1) * (SEG + 1) + i + 1;
      idx.push(a, b, d, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const BLACK = new THREE.Color(0x000000);
const WHITE = new THREE.Color(0xffffff);

function TileMesh({ z, x, y, anisotropy }: { z: number; x: number; y: number; anisotropy: number }) {
  const key = `${z}/${x}/${y}`;
  const [tex, setTex] = useState<THREE.Texture | null>(() => cache.get(key)?.tex ?? null);
  useEffect(() => {
    let alive = true;
    loadTile({ key, z, x, y }, anisotropy).then((t) => {
      if (alive) setTex(t);
    });
    return () => {
      alive = false;
    };
  }, [key, z, x, y, anisotropy]);
  // Finer levels sit a hair higher so they cover the coarser ones; all of them
  // clear the base sphere (and stay under the night-lights shell at 1.001).
  const geom = useMemo(() => tileGeometry(z, x, y, EARTH_R * (1.0003 + z * 0.00001)), [z, x, y]);
  useEffect(() => () => geom.dispose(), [geom]);
  if (!tex) return null;
  return (
    <mesh geometry={geom}>
      {/* faint self-glow: the night side reads as moonlit ground, not black */}
      <meshPhongMaterial map={tex} specular={BLACK} shininess={0} emissive={WHITE} emissiveMap={tex} emissiveIntensity={0.12} />
    </mesh>
  );
}

// Scratch objects (one globe drives this per frame).
const _inv = new THREE.Matrix4();
const _o = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();

function mercY(latRad: number) {
  return (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2;
}

export function EarthTiles({ earthRef }: { earthRef: RefObject<THREE.Group> }) {
  const { camera, gl, size } = useThree();
  const anisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);
  const [tiles, setTiles] = useState<TileSpec[]>([]);
  const shown = useRef("");
  const pending = useRef<{ key: string; since: number; list: TileSpec[] } | null>(null);

  useFrame(() => {
    const earth = earthRef.current;
    if (!earth || !(camera instanceof THREE.PerspectiveCamera)) return;

    // Camera ray into the Earth's own (rotating) frame.
    _inv.copy(earth.matrixWorld).invert();
    _o.copy(camera.position).applyMatrix4(_inv);
    camera.getWorldDirection(_d).transformDirection(_inv);

    // Where the view centre meets the ground (or the point straight below).
    const b = _o.dot(_d);
    const disc = b * b - (_o.lengthSq() - EARTH_R * EARTH_R);
    let dist: number;
    const t = disc > 0 ? -b - Math.sqrt(disc) : -1;
    if (t > 0) {
      _p.copy(_o).addScaledVector(_d, t);
      dist = t;
    } else {
      _p.copy(_o).setLength(EARTH_R);
      dist = _o.length() - EARTH_R;
    }

    const maxLat = THREE.MathUtils.degToRad(MAX_LAT);
    const lat = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(_p.y / EARTH_R, -1, 1)), -maxLat, maxLat);
    const u = ((Math.atan2(_p.z, -_p.x) / (Math.PI * 2)) % 1 + 1) % 1; // 0 at lng -180
    const v = mercY(lat);

    // Ground arc across the screen width → zoom level giving ~1 tile pixel per screen pixel.
    const halfW = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const arc = (2 * dist * halfW) / EARTH_R;
    const zf = Math.log2((size.width * Math.PI * 2 * Math.cos(lat)) / (256 * Math.max(arc, 1e-9)));
    const z = Math.min(MAX_Z, Math.round(zf));

    let key = "";
    const list: TileSpec[] = [];
    if (z >= MIN_Z) {
      // three rings: sharp at the view centre, coarser ones reaching out to
      // the horizon when the camera tilts (lowest level 3 so 7 tiles never wrap)
      const seen = new Set<string>();
      for (const lz of [Math.max(3, z - 4), Math.max(3, z - 2), z].filter((l, i, a) => a.indexOf(l) === i)) {
        const n = 2 ** lz;
        const cx = Math.floor(u * n);
        const cy = Math.min(n - 1, Math.floor(v * n));
        if (lz === z) key = `${z}/${cx}/${cy}`;
        for (let dy = -RADIUS; dy <= RADIUS; dy++) {
          const y = cy + dy;
          if (y < 0 || y >= n) continue;
          for (let dx = -RADIUS; dx <= RADIUS; dx++) {
            const x = (((cx + dx) % n) + n) % n;
            const k = `${lz}/${x}/${y}`;
            if (seen.has(k)) continue;
            seen.add(k);
            list.push({ key: k, z: lz, x, y });
          }
        }
      }
    }

    if (key === shown.current) {
      pending.current = null;
      return;
    }
    const now = performance.now();
    if (!pending.current || pending.current.key !== key) {
      pending.current = { key, since: now, list };
      return;
    }
    if (now - pending.current.since < SETTLE_MS) return;
    shown.current = key;
    setTiles(pending.current.list);
    evict(new Set(pending.current.list.map((s) => s.key)));
    pending.current = null;
  });

  return (
    <group>
      {tiles.map((t) => (
        <TileMesh key={t.key} z={t.z} x={t.x} y={t.y} anisotropy={anisotropy} />
      ))}
    </group>
  );
}
