import * as THREE from "three";
import { PALETTE } from "./palette";
import type { Track } from "./track";

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SEA_Y = -2;
/** How far below the road centreline the ground shelf sits. Banked road edges dip up to ~0.5 m. */
export const GROUND_DROP = 0.6;
export const SEABED_Y = -7;

/** Width of dry land either side of the road centre line at distance s. It
 *  swells and narrows, so some stretches are a bare causeway and others are
 *  wide enough for a little seaside town. */
export function shoreWidth(s: number) {
  const a = 0.5 + 0.5 * Math.sin(s * 0.011 + 1.3);
  const b = 0.5 + 0.5 * Math.sin(s * 0.0043 + 0.4);
  const base = 20 + 20 * a * b;
  // where a stretch is lined with city buildings the land is wide, so there is room for them
  const c = cityZoneAt(s);
  return c > 0 ? base + (CITY_LAND - base) * c : base;
}

/** How far the ground falls away below the road in a city stretch: the road is a raised
 *  highway over the city, and the buildings stand on the ground far below it, so their bases are
 *  never seen. It is limited so the ground never drops under the sea. */
export const CITY_DROP = 20;
export function cityDrop(roadY: number, s: number) {
  const room = roadY - GROUND_DROP - (SEA_Y + 1.2); // the road's height above the lowest dry ground
  return Math.max(0, Math.min(CITY_DROP, room)) * cityZoneAt(s);
}

/** The land width in a city stretch, metres either side of the road centre line. */
export const CITY_LAND = 64;
let cityZones: [number, number][] = [];
/** Set when a track is built: which stretches are city streets. */
export function setCityZones(z: [number, number][]) {
  cityZones = z;
}
/** 0 outside a city stretch, 1 inside, easing over 60 m at each end. */
export function cityZoneAt(s: number) {
  let best = 0;
  for (const [a, b] of cityZones) {
    const t = Math.min((s - (a - 60)) / 60, (b + 60 - s) / 60);
    best = Math.max(best, Math.min(1, Math.max(0, t)));
  }
  return best * best * (3 - 2 * best);
}

/** A coarse terrain mesh that hugs the road: a flat shelf at road height out
 *  to the shore, then a cliff dropping into the sea. */
export function buildTerrain(track: Track): THREE.BufferGeometry {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < track.count; i++) {
    const x = track.pos[i * 3];
    const z = track.pos[i * 3 + 2];
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const MARGIN = 90;
  const CELL = track.length > 10000 ? 10 : 7; // a bigger world gets slightly coarser ground
  minX -= MARGIN;
  minZ -= MARGIN;
  const nx = Math.ceil((maxX + MARGIN - minX) / CELL) + 1;
  const nz = Math.ceil((maxZ + MARGIN - minZ) / CELL) + 1;

  const sub: number[] = [];
  const every = Math.max(1, Math.round(9 / track.step)); // about one point every 9 m
  for (let i = 0; i < track.count; i += every) sub.push(i);
  // a hash grid over those points, so each terrain vertex only looks at its neighbours
  // (a long lap would otherwise take far too long to build)
  const HC = 80;
  const hash = new Map<number, number[]>();
  const hkey = (cx: number, cz: number) => cx * 100003 + cz;
  for (const idx of sub) {
    const k = hkey(Math.floor(track.pos[idx * 3] / HC), Math.floor(track.pos[idx * 3 + 2] / HC));
    const list = hash.get(k);
    if (list) list.push(idx);
    else hash.set(k, [idx]);
  }

  const positions = new Float32Array(nx * nz * 3);
  const colors = new Float32Array(nx * nz * 3);
  const land = new THREE.Color(PALETTE.land);
  const sand = new THREE.Color(PALETTE.sand);
  const cliff = new THREE.Color(PALETTE.cliff);
  const c = new THREE.Color();

  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = minX + i * CELL;
      const z = minZ + j * CELL;
      let best = Infinity;
      let bi = 0;
      const cx = Math.floor(x / HC);
      const cz = Math.floor(z / HC);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const list = hash.get(hkey(cx + ox, cz + oz));
          if (!list) continue;
          for (const idx of list) {
            const dx = x - track.pos[idx * 3];
            const dz = z - track.pos[idx * 3 + 2];
            const d2 = dx * dx + dz * dz;
            if (d2 < best) {
              best = d2;
              bi = idx;
            }
          }
        }
      }
      // nothing near: open water, at the sea bed, with the cliff colour
      if (!Number.isFinite(best)) {
        const v0 = (j * nx + i) * 3;
        positions[v0] = x;
        positions[v0 + 1] = SEABED_Y;
        positions[v0 + 2] = z;
        colors[v0] = cliff.r;
        colors[v0 + 1] = cliff.g;
        colors[v0 + 2] = cliff.b;
        continue;
      }
      const d = Math.sqrt(best);
      const top = track.pos[bi * 3 + 1] - GROUND_DROP - cityDrop(track.pos[bi * 3 + 1], bi * track.step);
      const D = shoreWidth(bi * track.step);
      let y = top;
      if (d > D) {
        const t = Math.min(1, (d - D) / 11);
        y = top + (SEABED_Y - top) * (t * t * (3 - 2 * t));
      }
      // under the flyover the ground falls away to the sea bed
      const bridged = track.bridgeAt(bi * track.step);
      if (bridged > 0) y += (SEABED_Y - y) * (bridged * bridged * (3 - 2 * bridged));
      // jitter so the shelf reads as hand-made low poly, not a perfect plane
      const h = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
      const jit = h - Math.floor(h);

      if (bridged > 0.5) c.copy(cliff);
      else if (d < D - 3) c.copy(land).lerp(sand, jit * 0.08);
      else if (d < D + 1.5) c.copy(sand).lerp(land, 0.45);
      else c.copy(cliff);

      const v = (j * nx + i) * 3;
      positions[v] = x;
      positions[v + 1] = y;
      positions[v + 2] = z;
      colors[v] = c.r;
      colors[v + 1] = c.g;
      colors[v + 2] = c.b;
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const cc = a + nx;
      const d = cc + 1;
      indices.push(a, cc, b, b, cc, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** Bounding box of the track in xz, with a margin. */
export function trackBounds(track: Track, margin = 0) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < track.count; i++) {
    const x = track.pos[i * 3];
    const z = track.pos[i * 3 + 2];
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return {
    minX: minX - margin,
    maxX: maxX + margin,
    minZ: minZ - margin,
    maxZ: maxZ + margin,
  };
}
