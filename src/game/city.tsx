"use client";

import { useMemo } from "react";
import * as THREE from "three";
import { WALL_AT } from "./physics";
import { chunkedInstances } from "./chunks";
import { makeSample, type Track } from "./track";
import { GROUND_DROP, cityDrop, mulberry32 } from "./worldgen";
import { groundShadow, groundShadowMaterial } from "./art";
import { modelsFrom, useBuildings } from "./buildingKit";

// City stretches: where the road is raised over a night city. Both sides are lined with the
// pack's low-poly buildings, dark, with some of their windows lit, standing on the ground far
// below the road. The sky over a city stretch goes dark and starry (the game loop does that,
// from cityAt).

// which buildings of the pack are used in the city, how tall they are (above the road's
// ground, in metres) and how often
const CITY_MIX: { id: string; weight: number; minH: number; maxH: number }[] = [
  { id: "E", weight: 0.22, minH: 70, maxH: 110 },
  { id: "D", weight: 0.26, minH: 55, maxH: 90 },
  { id: "C", weight: 0.26, minH: 50, maxH: 85 },
  { id: "F", weight: 0.14, minH: 45, maxH: 70 },
  { id: "A", weight: 0.12, minH: 42, maxH: 62 },
];

export function City({ track }: { track: Track }) {
  const scene = useBuildings();
  const group = useMemo(() => {
    const grp = new THREE.Group();
    if (track.cities.length === 0) return grp;
    const models = modelsFrom(scene);
    const rnd = mulberry32(2024);
    const sample = makeSample();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const place = (x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number) =>
      m.compose(pos.set(x, y, z), q.setFromEuler(e.set(0, yaw, 0)), sc.set(sx, sy, sz)).clone();

    // matrices per model, and the soft shadows at their feet
    const placed: Record<string, THREE.Matrix4[]> = {};
    const shadows: THREE.Matrix4[] = [];
    const pick = () => {
      let r = rnd();
      for (const c of CITY_MIX) {
        if ((r -= c.weight) <= 0) return c;
      }
      return CITY_MIX[0];
    };

    for (const [z0, z1] of track.cities) {
      for (const side of [-1, 1]) {
        let s = z0 + 6 + rnd() * 20;
        while (s < z1 - 6) {
          const c = pick();
          const mod = models[c.id];
          if (!mod) break;
          const H = c.minH + rnd() * (c.maxH - c.minH);
          const k = H / mod.h; // across and along the road the building keeps its shape
          const w = mod.w * k;
          const d = mod.d * k;
          track.sample(s + w / 2, sample);
          const off = WALL_AT + 6 + d / 2 + rnd() * 4;
          const p = sample.p.clone().addScaledVector(sample.r, side * off);
          const yaw = Math.atan2(-side * sample.r.x, -side * sample.r.z);
          // the building stands on the ground far below the raised road, and is taller by that
          // drop, so its top still rises above the road and its base is never in view
          const drop = cityDrop(p.y, s);
          const ky = (H + drop) / mod.h;
          (placed[c.id] ??= []).push(place(p.x, p.y - GROUND_DROP - drop, p.z, yaw, k, ky, k));
          shadows.push(groundShadow(p.x, p.y - GROUND_DROP - drop, p.z, yaw, w, d));
          // the next one starts past this one, with a gap that is sometimes wide
          s += w + 4 + rnd() * (rnd() < 0.25 ? 40 : 10);
        }
      }
    }
    for (const [id, list] of Object.entries(placed)) {
      for (const leaf of models[id].leaves) grp.add(chunkedInstances(leaf.geo, leaf.mat, list));
    }
    // the soft dark pools round the foot of every building
    grp.add(chunkedInstances(new THREE.PlaneGeometry(1, 1), groundShadowMaterial(), shadows));
    return grp;
  }, [track, scene]);
  return <primitive object={group} />;
}
