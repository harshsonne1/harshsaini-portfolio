"use client";

import { useMemo } from "react";
import * as THREE from "three";
import { WALL_AT } from "./physics";
import { makeSample, type Track } from "./track";

// The tunnel: a dark concrete tube over one long straight. Everything is placed in the
// road's own frame (banked right, surface normal, tangent), so it follows the slope.
// Inside it is lit only by neon: two rows of ceiling strips, glowing kerb lines along
// both walls, and a violet ring of light every few car lengths. The mouths have a
// heavy frame with a glowing edge.

const hdr = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k);
const IN = WALL_AT + 1.1; // half the clear width
const H = 7.4; // clear height

export function Tunnel({ track }: { track: Track }) {
  const group = useMemo(() => {
    const grp = new THREE.Group();
    if (track.tunnels.length === 0) return grp;
    const sample = makeSample();
    const base = new THREE.Matrix4();
    const loc = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    // a box placed in road space: x across, y up from the surface, z along
    const put = (x: number, y: number, z: number, sx: number, sy: number, sz: number, rz = 0) => {
      q.setFromEuler(e.set(0, 0, rz));
      loc.compose(v.set(x, y, z), q, sc.set(sx, sy, sz));
      return base.clone().multiply(loc);
    };
    const at = (s: number) => {
      track.sample(s, sample);
      base.makeBasis(sample.rb, sample.n, sample.t).setPosition(sample.p);
    };

    const SEG = 4;
    const shell: THREE.Matrix4[] = [];
    const pinkGlow: THREE.Matrix4[] = [];
    const orangeGlow: THREE.Matrix4[] = [];
    const violetGlow: THREE.Matrix4[] = [];
    let n = 0;
    for (const [t0, t1] of track.tunnels) for (let s = t0; s < t1; s += SEG, n++) {
      at(s + SEG / 2);
      for (const side of [-1, 1]) {
        shell.push(put(side * (IN + 0.65), H / 2, 0, 1.3, H + 1.2, SEG + 0.05)); // wall
        shell.push(put(side * (IN - 0.1), H - 0.55, 0, 2.2, 0.9, SEG + 0.05, side * 0.78)); // arched shoulder
        // the glowing kerb line low on the wall
        (side < 0 ? pinkGlow : orangeGlow).push(put(side * (IN - 0.02), 0.5, 0, 0.12, 0.16, SEG + 0.05));
      }
      shell.push(put(0, H + 0.6, 0, IN * 2 + 2.6, 1.2, SEG + 0.05)); // roof
      // two rows of ceiling strips with gaps between, so they read as passing lights
      if (n % 2 === 0) {
        for (const side of [-1, 1]) {
          (side < 0 ? pinkGlow : orangeGlow).push(put(side * 3.6, H - 0.06, 0, 0.34, 0.1, SEG * 0.62));
        }
      }
      // a ring of violet light across the ceiling and down both walls
      if (n % 7 === 3) {
        violetGlow.push(put(0, H - 0.12, 0, IN * 1.5, 0.16, 0.3));
        for (const side of [-1, 1]) {
          violetGlow.push(put(side * (IN - 0.05), H / 2 + 0.4, 0, 0.14, H - 1.6, 0.3));
        }
      }
    }

    // the mouths: a heavy lintel and posts, with a glowing edge
    const mouthGlow: THREE.Matrix4[] = [];
    for (const [s, dirn] of track.tunnels.flatMap(([a, b]) => [[a, -1], [b, 1]] as const)) {
      at(s);
      shell.push(put(0, H + 1.5, dirn * 0.6, IN * 2 + 5.4, 2.4, 2.4));
      mouthGlow.push(put(0, H + 0.18, dirn * 1.85, IN * 2 + 1.2, 0.2, 0.18));
      for (const side of [-1, 1]) {
        shell.push(put(side * (IN + 1.9), H / 2 + 0.3, dirn * 0.6, 2.4, H + 1.4, 2.4));
        mouthGlow.push(put(side * (IN + 0.62), H / 2 + 0.2, dirn * 1.85, 0.18, H - 0.4, 0.18));
      }
    }

    const inst = (mat: THREE.Material, mats: THREE.Matrix4[]) => {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, Math.max(1, mats.length));
      mesh.count = mats.length;
      mats.forEach((mx, i) => mesh.setMatrixAt(i, mx));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      return mesh;
    };
    const concrete = new THREE.MeshStandardMaterial({ color: "#1d0f36", flatShading: true, roughness: 0.95 });
    const glow = (hex: string, k: number) => new THREE.MeshBasicMaterial({ color: hdr(hex, k), toneMapped: false });
    grp.add(
      inst(concrete, shell),
      inst(glow("#ff3fa4", 3.4), pinkGlow),
      inst(glow("#ff8a3a", 3.4), orangeGlow),
      inst(glow("#8a5bff", 3.0), violetGlow),
      inst(glow("#ffd7a0", 3.0), mouthGlow),
    );
    return grp;
  }, [track]);
  return <primitive object={group} />;
}
