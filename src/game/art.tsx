"use client";

import { useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { WALL_AT } from "./physics";
import { makeSample, type Track } from "./track";
import { GROUND_DROP, SEA_Y, mulberry32, shoreWidth, trackBounds } from "./worldgen";
import { prep, profile } from "./geom";
import { addRim } from "./rim";
import { chunkedInstances } from "./chunks";
import { modelsFrom, useBuildings } from "./buildingKit";

const UP = new THREE.Vector3(0, 1, 0);
const hdr = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k);

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
function compose(x: number, y: number, z: number, yaw: number, sx: number, sy = sx, sz = sx) {
  _p.set(x, y, z);
  _q.setFromAxisAngle(UP, yaw);
  _s.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) {
  return chunkedInstances(geo, mat, mats);
}

// ------------------------------------------------------------- mountains

/** Layered low-poly ridges ringed round the horizon. Nearest is dark purple,
 *  farthest is hazy salmon, so they stack like the layered hills in the
 *  reference. They ignore fog on purpose: the haze is baked into their colours. */
export function Hills({ track }: { track: Track }) {
  const mesh = useMemo(() => {
    const b = trackBounds(track, 0);
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const base = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2;
    const haze = new THREE.Color("#f07a82");
    const layers = [
      { R: base + 750, H: 120, color: "#6a2584", seed: 11 },
      { R: base + 1200, H: 150, color: "#b6407e", seed: 22 },
      { R: base + 1650, H: 175, color: "#e46c7c", seed: 33 },
    ];
    const geos: THREE.BufferGeometry[] = [];
    for (const L of layers) {
      const rnd = mulberry32(L.seed);
      const ph = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
      const N = 220;
      const pos: number[] = [];
      const col: number[] = [];
      const idx: number[] = [];
      const top = new THREE.Color(L.color);
      const foot = new THREE.Color(L.color).lerp(haze, 0.55);
      for (let i = 0; i <= N; i++) {
        const th = (i / N) * Math.PI * 2;
        const n =
          0.55 * Math.sin(2 * th + ph[0]) +
          0.32 * Math.sin(5 * th + ph[1]) +
          0.2 * Math.sin(11 * th + ph[2]) +
          0.1 * Math.sin(23 * th + ph[3]) -
          0.18;
        const h = Math.max(0, n) * L.H * (0.9 + rnd() * 0.2);
        const x = cx + Math.cos(th) * L.R;
        const z = cz + Math.sin(th) * L.R;
        pos.push(x, SEA_Y + h, z, x, SEA_Y - 40, z);
        col.push(top.r, top.g, top.b, foot.r, foot.g, foot.b);
        if (i < N) {
          const a = i * 2;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      geos.push(g);
    }
    const grp = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      fog: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    for (const g of geos) {
      const m = new THREE.Mesh(g, mat);
      m.frustumCulled = false;
      grp.add(m);
    }
    return grp;
  }, [track]);
  return <primitive object={mesh} />;
}

// ----------------------------------------------------------- street lamps

export function Lamps({ track, avoid }: { track: Track; avoid: number }) {
  const group = useMemo(() => {
    const sample = makeSample();
    const poles: THREE.Matrix4[] = [];
    const arms: THREE.Matrix4[] = [];
    const lights: THREE.Matrix4[] = [];
    let n = 0;
    for (let s = 40; s < track.length - 30; s += 44) {
      if (Math.abs(s - avoid) < 45 || track.tunnelAt(s) > 0.02) continue;
      const side = n++ % 2 === 0 ? 1 : -1;
      track.sample(s, sample);
      const p = sample.p.clone().addScaledVector(sample.r, side * (WALL_AT + 1.0));
      // the arm reaches out over the road
      const to = sample.r.clone().multiplyScalar(-side);
      const yaw = Math.atan2(-to.z, to.x);
      const top = 7.4;
      poles.push(compose(p.x, p.y + top / 2, p.z, 0, 0.17, top, 0.17));
      arms.push(compose(p.x + to.x * 1.5, p.y + top, p.z + to.z * 1.5, yaw, 3.0, 0.13, 0.13));
      lights.push(compose(p.x + to.x * 2.3, p.y + top - 0.1, p.z + to.z * 2.3, yaw, 1.5, 0.07, 0.24));
    }
    const grp = new THREE.Group();
    const dark = new THREE.MeshBasicMaterial({ color: "#1a0c30" });
    const glow = new THREE.MeshBasicMaterial({ color: hdr("#ffb25a", 3.4), toneMapped: false });
    const box = new THREE.BoxGeometry(1, 1, 1);
    grp.add(instanced(box, dark, poles), instanced(box, dark, arms), instanced(box, glow, lights));
    return grp;
  }, [track, avoid]);
  return <primitive object={group} />;
}

// ----------------------------------------------- hotels and modern villas

export interface Site {
  s: number;
  side: -1 | 1;
  kind: "hotel" | "villa";
}

/** Where the buildings go. Shared with the palm scatter so trees stay out of them. */
export function landmarkSites(track: Track, avoid: number): Site[] {
  const rnd = mulberry32(777);
  const sites: Site[] = [];
  let lastHotel = -999;
  for (let s = 70; s < track.length - 50; s += 5) {
    if (Math.abs(s - avoid) < 55) continue;
    // the start of the lap is left as it was: the stands and pits, the palms and the road, with
    // no houses or hotels crowding the grid (and none on the run-in to the line either)
    if (s < 1100 || s > track.length - 450) continue;
    const D = shoreWidth(s);
    if (D < 23 || track.bridgeAt(s) > 0.02 || track.tunnelAt(s) > 0.02 || track.cityAt(s) > 0.02) continue;
    // fewer buildings along the open road: wider gaps, and many places are left empty
    if (sites.some((q) => Math.abs(q.s - s) < 120)) continue;
    const hotel = D >= 29 && s - lastHotel > 480 && rnd() < 0.4;
    if (!hotel && rnd() > 0.3) continue;
    if (hotel) lastHotel = s;
    sites.push({ s, side: rnd() < 0.5 ? -1 : 1, kind: hotel ? "hotel" : "villa" });
  }
  return sites;
}

// ------------------------------------------------------------ lit facades
//
// The towers are dark glass and concrete, almost black against the sky, with the lights on:
// every floor is a row of windows, some lit warm, some off, some floors lit right across.
// One small texture holds eight different floors (row 0 is dark, for the roofs and the
// ledges); each floor of a tower picks one of the rows and a random slide along it, so no
// two floors, and no two towers, match.

const FLOOR_ROWS = 8;

export function facadeTexture() {
  const W = 256;
  const ROW = 32;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = ROW * FLOOR_ROWS;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, c.width, c.height);
  const rnd = mulberry32(4242);
  const lit = ["#ffd9a0", "#fff0cf", "#ffc07a", "#ffe6b8", "#ff9fd4", "#a8e4ff"];
  // how much of each row is lit: mostly sparse, like a city seen from far off; row 0 is dark
  const share = [0, 0.5, 0.34, 0.22, 0.14, 0.08, 0.3, 0];
  const COLS = 24; // tiny windows: a floor is a thin line of little dots, two lines to a floor
  const pitch = W / COLS;
  for (let r = 1; r < FLOOR_ROWS - 1; r++) {
    for (const wy of [6, 19]) {
      for (let i = 0; i < COLS; i++) {
        if (rnd() > share[r]) continue;
        const col = r === 6 ? (rnd() < 0.7 ? lit[4] : lit[0]) : rnd() < 0.92 ? lit[Math.floor(rnd() * 4)] : lit[4 + Math.floor(rnd() * 2)];
        g.fillStyle = col;
        g.globalAlpha = 0.55 + rnd() * 0.45;
        g.fillRect(i * pitch + 2.5, r * ROW + wy, pitch - 5, 6);
      }
    }
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 4;
  return t;
}

/** Like prep, but keeps a uv set that points a box's side faces at one floor row of the facade
 *  texture (row = 0 for a dark, unlit part), slid sideways by shift. */
export function prepFloor(g: THREE.BufferGeometry, hex: string, row: number, shift: number) {
  const out = g.toNonIndexed();
  const uv = out.getAttribute("uv");
  const nor = out.getAttribute("normal");
  const arr = new Float32Array(uv.count * 2);
  for (let i = 0; i < uv.count; i++) {
    if (row === 0 || Math.abs(nor.getY(i)) > 0.5) {
      arr[i * 2] = 0.01;
      arr[i * 2 + 1] = 0.01;
    } else {
      arr[i * 2] = uv.getX(i) + shift;
      arr[i * 2 + 1] = (row + 0.02 + uv.getY(i) * 0.96) / FLOOR_ROWS;
    }
  }
  out.setAttribute("uv", new THREE.BufferAttribute(arr, 2));
  const col = new THREE.Color(hex);
  const cols = new Float32Array(uv.count * 3);
  const pos = out.getAttribute("position");
  for (let i = 0; i < uv.count; i++) {
    // the lower storeys are in shadow: the walls fade to black towards the ground, so
    // there is no visible base line where a tower meets the street
    const y = pos.getY(i);
    const k = 0.12 + 0.88 * Math.min(1, Math.max(0, y / 26)) ** 1.4;
    cols.set([col.r * k, col.g * k, col.b * k], i * 3);
  }
  out.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  return out;
}

export function hotelGeometry(w: number, floors: number, seed: number, d = w * 0.9) {
  const rnd = mulberry32(seed);
  const parts: THREE.BufferGeometry[] = [];
  const slabH = 2.9;
  let y = 0;
  // one plain, dark block: no ledges or bands, so the only light is the little windows
  for (let f = 0; f < floors; f++) {
    const slab = new THREE.BoxGeometry(w, slabH, d);
    slab.translate(0, y + slabH / 2, 0);
    const row = 1 + Math.floor(rnd() * (FLOOR_ROWS - 1));
    parts.push(prepFloor(slab, f % 2 ? "#0c0c20" : "#10102a", row, Math.floor(rnd() * 24) / 24));
    y += slabH;
  }
  const crown = new THREE.BoxGeometry(w * 0.55, 3.2, d * 0.5);
  crown.translate(0, y + 1.6, 0);
  parts.push(prepFloor(crown, "#0a0a1a", 0, 0));
  const mast = new THREE.BoxGeometry(0.25, 7, 0.25);
  mast.translate(w * 0.15, y + 3.2 + 3.5, 0);
  parts.push(prepFloor(mast, "#1a1638", 0, 0));
  return mergeGeometries(parts, false)!;
}

/** A soft dark pool on the ground around a building: it takes the hard line out of where the
 *  building meets the ground. Matrices are placed with groundShadow. */
let _shadowTex: THREE.CanvasTexture | null = null;
export function groundShadowMaterial() {
  if (!_shadowTex) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (let i = 0; i <= 10; i++) r.addColorStop(i / 10, `rgba(0,0,0,${(Math.exp(-3.0 * (i / 10) ** 2) * (1 - (i / 10) ** 3)).toFixed(3)})`);
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
    _shadowTex = new THREE.CanvasTexture(c);
  }
  return new THREE.MeshBasicMaterial({ map: _shadowTex, transparent: true, depthWrite: false, opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -2, fog: false });
}
const _qs = new THREE.Quaternion();
const _qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const _ps = new THREE.Vector3();
const _ss = new THREE.Vector3();
export function groundShadow(x: number, y: number, z: number, yaw: number, w: number, d: number) {
  _qs.setFromAxisAngle(UP, yaw).multiply(_qx);
  return new THREE.Matrix4().compose(_ps.set(x, y + 0.07, z), _qs, _ss.set(w * 2.4, d * 2.4, 1));
}

function villaGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const base = new THREE.BoxGeometry(16, 4, 10);
  base.translate(0, 2, 0);
  parts.push(prep(base, "#6a4aa6"));
  const slab = new THREE.BoxGeometry(17.4, 0.5, 11.4);
  slab.translate(0, 4.25, 0);
  parts.push(prep(slab, "#3c2a74"));
  const upper = new THREE.BoxGeometry(10, 3.2, 8);
  upper.translate(-2.5, 4.5 + 1.6, 0);
  parts.push(prep(upper, "#8660c4"));
  const roof = profile(
    [
      [-4.7, 0],
      [0, 2.9],
      [4.7, 0],
    ],
    10.8,
    0.02,
  );
  roof.translate(-2.5, 4.5 + 3.2, 0);
  parts.push(prep(roof, "#a470de"));
  const car = new THREE.BoxGeometry(4.6, 2.4, 5);
  car.translate(6.6, 1.2, 6.5);
  parts.push(prep(car, "#2c1c54"));
  return mergeGeometries(parts, false)!;
}

function villaWindows() {
  const rnd = mulberry32(55);
  const w: THREE.BufferGeometry[] = [];
  const add = (x: number, y: number, z: number, ww: number, hh: number) => {
    const g = new THREE.PlaneGeometry(ww, hh);
    g.translate(x, y, z);
    w.push(prep(g, "#ffffff"));
  };
  // the ground floor is a run of shop-front windows, some lit; a few small ones above
  for (const x of [-5.6, -2.0, 1.6, 5.2]) if (rnd() < 0.75) add(x, 2.0, 5.02, 2.6, 2.0);
  for (const x of [-5.2, -2.4, 0.4]) if (rnd() < 0.6) add(x, 6.1, 4.02, 1.4, 1.3);
  if (!w.length) add(0, 2.0, 5.02, 2.6, 2.0);
  return mergeGeometries(w, false)!;
}

/** Neon trim, like the strips on a Miami deco front: tall pink bars at the corners and a cyan
 *  line under the roof edge. */
function villaNeon() {
  const parts: THREE.BufferGeometry[] = [];
  const bar = (x: number, y: number, z: number, sx: number, sy: number, sz: number, hex: string) => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    g.translate(x, y, z);
    parts.push(prep(g, hex));
  };
  bar(-7.9, 2.2, 5.05, 0.28, 4.2, 0.28, "#ff4fb0");
  bar(7.9, 2.2, 5.05, 0.28, 4.2, 0.28, "#ff4fb0");
  bar(0, 4.08, 5.06, 15.4, 0.14, 0.14, "#5fe6ff");
  bar(-2.5, 7.9, 4.06, 9.6, 0.12, 0.12, "#ff7ad0");
  return mergeGeometries(parts, false)!;
}

export function Landmarks({ track, avoid }: { track: Track; avoid: number }) {
  const pack = useBuildings();
  const group = useMemo(() => {
    const sites = landmarkSites(track, avoid);
    const models = modelsFrom(pack);
    // the tall buildings along the open road are the pack's towers
    const HOTELS = ["E", "D", "C"].filter((id) => models[id]);
    const hotelPlaced: Record<string, THREE.Matrix4[]> = {};
    const sample = makeSample();
    const grp = new THREE.Group();

    const villaMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 });
    const glass = new THREE.MeshBasicMaterial({
      vertexColors: true,
      color: hdr("#ffb2d8", 1.15),
      toneMapped: false,
    });

    const neon = new THREE.MeshBasicMaterial({ vertexColors: true, color: hdr("#ffffff", 2.2), toneMapped: false });
    const villas: THREE.Matrix4[] = [];
    const shadows: THREE.Matrix4[] = [];
    let h = 0;

    for (const site of sites) {
      track.sample(site.s, sample);
      const face = (off: number) => {
        const p = sample.p.clone().addScaledVector(sample.r, site.side * off);
        const yaw = Math.atan2(-site.side * sample.r.x, -site.side * sample.r.z);
        return { p, yaw };
      };
      if (site.kind === "hotel") {
        const id = HOTELS[h++ % HOTELS.length];
        const mod = models[id];
        const H = 55 + ((h * 37) % 40); // metres
        const k = H / mod.h;
        // the whole footprint has to stand on the flat shelf: past its edge the ground drops
        // to the sea, and a tower there would hang in the air. Slim it to fit the land.
        const room = shoreWidth(site.s) - 6 - (WALL_AT + 5);
        const f = Math.min(1, room / (mod.d * k), room / (mod.w * k));
        if (f < 0.45) continue;
        const kx = k * f;
        const { p, yaw } = face(WALL_AT + 5 + (mod.d * kx) / 2);
        (hotelPlaced[id] ??= []).push(compose(p.x, p.y - GROUND_DROP, p.z, yaw, kx, k, kx));
        shadows.push(groundShadow(p.x, p.y - GROUND_DROP, p.z, yaw, mod.w * kx, mod.d * kx));
      } else {
        if (shoreWidth(site.s) < WALL_AT + 3.5 + 11 + 6) continue; // not enough dry land for it
        const { p, yaw } = face(WALL_AT + 3.5 + 5.5);
        villas.push(compose(p.x, p.y - GROUND_DROP, p.z, yaw, 1));
        shadows.push(groundShadow(p.x, p.y - GROUND_DROP, p.z, yaw, 16, 10));
      }
    }
    for (const [id, list] of Object.entries(hotelPlaced)) {
      for (const leaf of models[id].leaves) grp.add(chunkedInstances(leaf.geo, leaf.mat, list));
    }
    grp.add(instanced(villaGeometry(), villaMat, villas));
    grp.add(instanced(villaWindows(), glass, villas));
    grp.add(instanced(villaNeon(), neon, villas));
    grp.add(instanced(new THREE.PlaneGeometry(1, 1), groundShadowMaterial(), shadows));
    return grp;
  }, [track, avoid, pack]);
  return <primitive object={group} />;
}
