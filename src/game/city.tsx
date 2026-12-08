"use client";

import { useMemo } from "react";
import * as THREE from "three";
import { WALL_AT } from "./physics";
import { chunkedInstances } from "./chunks";
import { makeSample, type Track } from "./track";
import { GROUND_DROP, mulberry32 } from "./worldgen";
import { facadeTexture, groundShadow, groundShadowMaterial, hotelGeometry } from "./art";

// City stretches: where the road runs through a night city. Both sides are lined with dark
// towers, windows lit here and there, with tall neon signs standing out from the fronts, and
// every few hundred metres an overpass carries a green road sign across the road, like a
// highway through a big city after dark. The sky over a city stretch goes dark and starry
// (the game loop does that, from cityAt).

const hdr = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k);
const UP = new THREE.Vector3(0, 1, 0);

const SIGNS_ON = false;
const NEON = ["#ff4fb0", "#5fe6ff", "#9a6bff", "#ff9a4f", "#ff2f8a", "#7affb2"];

/** A tall neon sign: a dark panel, a glowing border and stacked, glyph-like marks. */
function signTexture(seed: number) {
  const rnd = mulberry32(seed);
  const c = document.createElement("canvas");
  c.width = 96;
  c.height = 384;
  const g = c.getContext("2d")!;
  const col = NEON[Math.floor(rnd() * NEON.length)];
  const col2 = NEON[Math.floor(rnd() * NEON.length)];
  g.fillStyle = "#0a0518";
  g.fillRect(0, 0, 96, 384);
  g.shadowColor = col;
  g.shadowBlur = 10;
  g.strokeStyle = col;
  g.lineWidth = 5;
  g.strokeRect(6, 6, 84, 372);
  g.lineWidth = 6;
  g.lineCap = "round";
  const cells = 4 + Math.floor(rnd() * 3);
  const h = 340 / cells;
  for (let i = 0; i < cells; i++) {
    g.strokeStyle = rnd() < 0.7 ? "#ffffff" : col2;
    g.shadowColor = g.strokeStyle as string;
    const y0 = 22 + i * h;
    // a glyph: a few strokes inside a cell
    const strokes = 3 + Math.floor(rnd() * 3);
    for (let k = 0; k < strokes; k++) {
      g.beginPath();
      if (rnd() < 0.5) {
        const y = y0 + 8 + rnd() * (h - 24);
        g.moveTo(24 + rnd() * 10, y);
        g.lineTo(60 + rnd() * 14, y);
      } else {
        const x = 28 + rnd() * 40;
        g.moveTo(x, y0 + 6 + rnd() * 10);
        g.lineTo(x + (rnd() - 0.5) * 8, y0 + h - 14 - rnd() * 8);
      }
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function City({ track }: { track: Track }) {
  const group = useMemo(() => {
    const grp = new THREE.Group();
    if (track.cities.length === 0) return grp;
    const rnd = mulberry32(2024);
    const sample = makeSample();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const place = (x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number) =>
      m.compose(pos.set(x, y, z), q.setFromEuler(e.set(0, yaw, 0)), sc.set(sx, sy, sz)).clone();

    // ---- the towers
    const facade = facadeTexture();
    const towerMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 1,
      emissive: new THREE.Color(1, 1, 1),
      emissiveMap: facade,
      emissiveIntensity: 1.6,
    });
    // a handful of shapes, each used many times at slightly different sizes
    const SHAPES: { w: number; d: number; floors: number }[] = [
      { w: 15, d: 14, floors: 9 },
      { w: 18, d: 16, floors: 13 },
      { w: 14, d: 18, floors: 17 },
      { w: 20, d: 15, floors: 7 },
      { w: 16, d: 20, floors: 21 },
      { w: 22, d: 18, floors: 11 },
      { w: 13, d: 13, floors: 24 },
    ];
    const geos = SHAPES.map((s, i) => hotelGeometry(s.w, s.floors, 100 + i * 7, s.d));
    const towers: THREE.Matrix4[][] = SHAPES.map(() => []);
    const signs: { m: THREE.Matrix4; v: number }[] = [];
    const shadows: THREE.Matrix4[] = [];
    const SIGN_VARIANTS = 8;
    const SLAB = 2.85;

    for (const [z0, z1] of track.cities) {
      for (let s = z0 + 10; s < z1 - 10; s += 32 + rnd() * 22) {
        for (const side of [-1, 1]) {
          if (rnd() < 0.2) continue; // a gap now and then, so it is not a solid wall
          const k = Math.floor(rnd() * SHAPES.length);
          const sh = SHAPES[k];
          const sxz = 0.9 + rnd() * 0.25;
          const sy = 0.8 + rnd() * 0.45;
          track.sample(s, sample);
          const off = WALL_AT + 5 + (sh.d * sxz) / 2 + rnd() * 4;
          const p = sample.p.clone().addScaledVector(sample.r, side * off);
          const yaw = Math.atan2(-side * sample.r.x, -side * sample.r.z);
          towers[k].push(place(p.x, p.y - GROUND_DROP, p.z, yaw, sxz, sy, sxz));
          shadows.push(groundShadow(p.x, p.y - GROUND_DROP, p.z, yaw, sh.w * sxz, sh.d * sxz));
          // a neon sign standing out from the road-facing front, on about half of them
          // (off for now: the skyline is dark, with nothing but small windows lit)
          if (SIGNS_ON && rnd() < 0.6) {
            const H = sh.floors * SLAB * sy;
            const sh2 = 6 + rnd() * 6;
            const front = (sh.d * sxz) / 2 + 0.15;
            const lx = (rnd() - 0.5) * sh.w * sxz * 0.6;
            const ly = Math.max(sh2 / 2 + 2, Math.min(H - sh2 / 2 - 2, H * (0.25 + rnd() * 0.5)));
            // local (lx, ly, front) placed in the building's frame
            const wp = new THREE.Vector3(lx, ly, front).applyAxisAngle(UP, yaw).add(p).add(new THREE.Vector3(0, -GROUND_DROP, 0));
            signs.push({ m: place(wp.x, wp.y, wp.z, yaw, 1.6 + rnd() * 0.7, sh2, 1), v: Math.floor(rnd() * SIGN_VARIANTS) });
          }
        }
      }
    }
    towers.forEach((list, i) => {
      if (!list.length) return;
      grp.add(chunkedInstances(geos[i], towerMat, list));
    });

    // the soft dark pools round the foot of every tower
    {
      grp.add(chunkedInstances(new THREE.PlaneGeometry(1, 1), groundShadowMaterial(), shadows));
    }

    // neon signs: one instanced mesh per design
    const plane = new THREE.PlaneGeometry(1, 1);
    for (let v = 0; v < SIGN_VARIANTS; v++) {
      const list = signs.filter((sg) => sg.v === v);
      if (!list.length) continue;
      const mat = new THREE.MeshBasicMaterial({ map: signTexture(900 + v * 13), color: hdr("#ffffff", 1.7), toneMapped: false });
      grp.add(chunkedInstances(plane, mat, list.map((sg) => sg.m)));
    }

    return grp;
  }, [track]);
  return <primitive object={group} />;
}
