"use client";

import { useMemo } from "react";
import * as THREE from "three";
import { WALL_AT } from "./physics";
import { makeSample, type Track } from "./track";
import { GROUND_DROP, SEABED_Y, cityDrop } from "./worldgen";
import { addRim } from "./rim";

// The flyover: a deck under the road, low parapets with a glowing top edge, and
// pairs of pillars standing in the sea. All of it is placed with the road's own
// frame (tangent, banked right vector, surface normal), so it follows every
// slope and bend exactly.

const hdr = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k);
const DECK_HALF = WALL_AT + 3.2;

export function Bridge({ track }: { track: Track }) {
  const group = useMemo(() => {
    const grp = new THREE.Group();
    if (track.bridges.length === 0 && track.cities.length === 0) return grp;
    // the flyovers over the sea, and the city stretches, where the road is raised over the streets
    const ranges: { r: [number, number]; city: boolean }[] = [
      ...track.bridges.map((r) => ({ r, city: false })),
      ...track.cities.map((r) => ({ r, city: true })),
    ];
    const sample = makeSample();
    const m = new THREE.Matrix4();
    const sc = new THREE.Matrix4();
    const at = new THREE.Vector3();
    const frame = (p: THREE.Vector3, sx: number, sy: number, sz: number) =>
      m.makeBasis(sample.rb, sample.n, sample.t).setPosition(p).clone().multiply(sc.makeScale(sx, sy, sz));

    const SEG = 4;
    const deck: THREE.Matrix4[] = [];
    const parapet: THREE.Matrix4[] = [];
    const edge: THREE.Matrix4[] = [];
    for (const { r: [b0, b1], city } of ranges) for (let s = b0 + (city ? -40 : 20); s < b1 + (city ? 40 : -20); s += SEG) {
      track.sample(s + SEG / 2, sample);
      deck.push(frame(at.copy(sample.p).addScaledVector(sample.n, -1.0), DECK_HALF * 2, 1.8, SEG + 0.5));
      for (const side of [-1, 1]) {
        const lat = side * (DECK_HALF - 0.3);
        parapet.push(
          frame(at.copy(sample.p).addScaledVector(sample.rb, lat).addScaledVector(sample.n, 0.45), 0.55, 1.0, SEG + 0.4),
        );
        edge.push(
          frame(at.copy(sample.p).addScaledVector(sample.rb, lat).addScaledVector(sample.n, 0.98), 0.22, 0.1, SEG + 0.4),
        );
      }
    }

    const pillars: THREE.Matrix4[] = [];
    const beams: THREE.Matrix4[] = [];
    for (const { r: [b0, b1], city } of ranges) for (let s = b0 + (city ? -30 : 40); s < b1 + (city ? 30 : -40); s += 30) {
      track.sample(s, sample);
      // over the sea the pillars go down to the sea bed; over a city, to the ground below
      const floorY = city ? sample.p.y - GROUND_DROP - cityDrop(sample.p.y, s) : SEABED_Y;
      for (const side of [-1, 1]) {
        const base = at.copy(sample.p).addScaledVector(sample.rb, side * 5.6).addScaledVector(sample.n, -1.9);
        const h = Math.max(1, base.y - floorY);
        // cylinders are unit height with the pivot at the base, so scale y to reach the sea bed
        const tall = new THREE.Matrix4().compose(
          new THREE.Vector3(base.x, floorY, base.z),
          new THREE.Quaternion(),
          new THREE.Vector3(1.25, h, 1.25),
        );
        pillars.push(tall);
      }
      beams.push(frame(at.copy(sample.p).addScaledVector(sample.n, -2.2), 13.2, 1.1, 2.6));
    }

    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) => {
      const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, mats.length));
      mesh.count = mats.length;
      mats.forEach((mx, i) => mesh.setMatrixAt(i, mx));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      return mesh;
    };
    const box = new THREE.BoxGeometry(1, 1, 1);
    const pillarGeo = new THREE.CylinderGeometry(1, 1.35, 1, 8);
    pillarGeo.translate(0, 0.5, 0);
    const concrete = addRim(
      new THREE.MeshStandardMaterial({ color: "#2b1458", flatShading: true, roughness: 0.9 }),
      "#ff6fb0",
      0.7,
      2.6,
    );
    const pillarMat = addRim(
      new THREE.MeshStandardMaterial({ color: "#3a1a70", flatShading: true, roughness: 0.9 }),
      "#ff6fb0",
      0.8,
      2.2,
    );
    const glow = new THREE.MeshBasicMaterial({ color: hdr("#ff4fb0", 3.2), toneMapped: false });
    grp.add(
      inst(box, concrete, deck),
      inst(box, concrete, parapet),
      inst(box, glow, edge),
      inst(box, concrete, beams),
      inst(pillarGeo, pillarMat, pillars),
    );
    return grp;
  }, [track]);
  return <primitive object={group} />;
}
