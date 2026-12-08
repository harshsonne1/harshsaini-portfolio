"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { carFx } from "./carFx";

// Drift feedback: dark tyre marks laid down behind the rear wheels, and a
// plume of purple-pink smoke.

const MAX_SEG = 900; // skid segments kept per streak
const STREAKS = 8; // two lines per tyre, on all four tyres, like tread marks
const STREAK_HALF = 0.07; // half the width of one line
const STREAK_GAP = 0.105; // how far each line sits from the tyre's centre line
const OFFSETS = [-1, 1, -1, 1, -1, 1, -1, 1]; // which side of its tyre each line is on
const TYRE = [0, 0, 1, 1, 2, 2, 3, 3]; // 0 = right rear, 1 = left rear, 2 = right front, 3 = left front

export function Skids() {
  const mesh = useRef<THREE.Mesh>(null);
  const state = useMemo(() => {
    const verts = MAX_SEG * STREAKS * 4;
    const positions = new Float32Array(verts * 3);
    const indices: number[] = [];
    for (let i = 0; i < MAX_SEG * STREAKS; i++) {
      const b = i * 4;
      indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    const g = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(positions, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", attr);
    g.setIndex(indices);
    return {
      g,
      attr,
      positions,
      last: Array.from({ length: STREAKS }, () => new THREE.Vector3()),
      has: new Array(STREAKS).fill(false) as boolean[],
      head: new Array(STREAKS).fill(0) as number[],
      cur: Array.from({ length: STREAKS }, () => new THREE.Vector3()),
      epoch: 0,
    };
  }, []);

  useFrame(() => {
    const st = state;
    if (st.epoch !== carFx.reset) {
      st.positions.fill(0);
      st.has.fill(false);
      st.head.fill(0);
      st.epoch = carFx.reset;
      st.attr.needsUpdate = true;
    }
    const sliding = carFx.drift > 0.25 && carFx.v > 8;
    let wrote = false;
    for (let w = 0; w < STREAKS; w++) {
      const tyre = [carFx.rl, carFx.rr, carFx.fl, carFx.fr][TYRE[w]];
      st.cur[w].copy(tyre).addScaledVector(carFx.axis, OFFSETS[w] * STREAK_GAP);
      if (!sliding) {
        st.has[w] = false;
        continue;
      }
      if (st.has[w]) {
        const a = st.last[w];
        const b = st.cur[w];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        if (len > 0.04) {
          const nx = (-dz / len) * STREAK_HALF;
          const nz = (dx / len) * STREAK_HALF;
          const slot = (w * MAX_SEG + (st.head[w] % MAX_SEG)) * 4 * 3;
          const p = st.positions;
          p[slot] = a.x - nx;
          p[slot + 1] = a.y;
          p[slot + 2] = a.z - nz;
          p[slot + 3] = a.x + nx;
          p[slot + 4] = a.y;
          p[slot + 5] = a.z + nz;
          p[slot + 6] = b.x - nx;
          p[slot + 7] = b.y;
          p[slot + 8] = b.z - nz;
          p[slot + 9] = b.x + nx;
          p[slot + 10] = b.y;
          p[slot + 11] = b.z + nz;
          st.head[w]++;
          st.last[w].copy(b);
          wrote = true;
        }
      } else {
        st.last[w].copy(st.cur[w]);
        st.has[w] = true;
      }
    }
    if (wrote) st.attr.needsUpdate = true;
  });

  return (
    <mesh ref={mesh} geometry={state.g} frustumCulled={false} renderOrder={2}>
      <meshBasicMaterial color="#000000" transparent opacity={1} toneMapped={false} depthWrite={false} polygonOffset polygonOffsetFactor={-4} />
    </mesh>
  );
}

const N = 200; // smoke particles

export function Smoke() {
  const pts = useRef<THREE.Points>(null);
  const st = useMemo(() => {
    const pos = new Float32Array(N * 3).fill(-9999);
    const col = new Float32Array(N * 3);
    const vel = new Float32Array(N * 3);
    const life = new Float32Array(N);
    const g = new THREE.BufferGeometry();
    const pa = new THREE.BufferAttribute(pos, 3);
    const ca = new THREE.BufferAttribute(col, 3);
    pa.setUsage(THREE.DynamicDrawUsage);
    ca.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", pa);
    g.setAttribute("color", ca);
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const x = c.getContext("2d")!;
    const grad = x.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = grad;
    x.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    return { g, pos, col, vel, life, pa, ca, tex, next: 0 };
  }, []);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 1 / 30);
    const s = st;
    const emit = carFx.drift > 0.25 && carFx.v > 8;
    if (emit) {
      const burst = 1 + Math.floor(carFx.drift * 2);
      for (const w of [carFx.rl, carFx.rr]) {
        for (let k = 0; k < burst; k++) {
          const i = s.next++ % N;
          s.pos[i * 3] = w.x + (Math.random() - 0.5) * 0.4;
          s.pos[i * 3 + 1] = w.y + 0.2;
          s.pos[i * 3 + 2] = w.z + (Math.random() - 0.5) * 0.4;
          s.vel[i * 3] = (Math.random() - 0.5) * 1.6;
          s.vel[i * 3 + 1] = 0.9 + Math.random() * 1.1;
          s.vel[i * 3 + 2] = (Math.random() - 0.5) * 1.6;
          s.life[i] = 1;
        }
      }
    }
    for (let i = 0; i < N; i++) {
      if (s.life[i] <= 0) {
        s.col[i * 3] = s.col[i * 3 + 1] = s.col[i * 3 + 2] = 0;
        continue;
      }
      s.life[i] -= dt * 0.8;
      s.pos[i * 3] += s.vel[i * 3] * dt;
      s.pos[i * 3 + 1] += s.vel[i * 3 + 1] * dt;
      s.pos[i * 3 + 2] += s.vel[i * 3 + 2] * dt;
      const l = Math.max(0, s.life[i]);
      s.col[i * 3] = 0.5 * l * l;
      s.col[i * 3 + 1] = 0.36 * l * l;
      s.col[i * 3 + 2] = 0.58 * l * l;
    }
    s.pa.needsUpdate = true;
    s.ca.needsUpdate = true;
  });

  return (
    <points ref={pts} geometry={st.g} frustumCulled={false}>
      <pointsMaterial
        size={2.1}
        map={st.tex}
        vertexColors
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        sizeAttenuation
        toneMapped={false}
      />
    </points>
  );
}

const NS = 160; // spark particles

/** Orange sparks thrown off the wall side of the car when it hits or scrapes. */
export function Sparks() {
  const st = useMemo(() => {
    const pos = new Float32Array(NS * 3).fill(-9999);
    const col = new Float32Array(NS * 3);
    const vel = new Float32Array(NS * 3);
    const life = new Float32Array(NS);
    const g = new THREE.BufferGeometry();
    const pa = new THREE.BufferAttribute(pos, 3);
    const ca = new THREE.BufferAttribute(col, 3);
    pa.setUsage(THREE.DynamicDrawUsage);
    ca.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", pa);
    g.setAttribute("color", ca);
    const c = document.createElement("canvas");
    c.width = c.height = 32;
    const x = c.getContext("2d")!;
    const grad = x.createRadialGradient(16, 16, 1, 16, 16, 15);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.4, "rgba(255,255,255,0.8)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = grad;
    x.fillRect(0, 0, 32, 32);
    // a wide, soft halo for the glow around each spark: a smooth bell, brightest at the middle
    const hc = document.createElement("canvas");
    hc.width = hc.height = 64;
    const hx = hc.getContext("2d")!;
    const hg = hx.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (let i = 0; i <= 10; i++) hg.addColorStop(i / 10, `rgba(255,255,255,${Math.exp(-4.2 * (i / 10) ** 2).toFixed(3)})`);
    hx.fillStyle = hg;
    hx.fillRect(0, 0, 64, 64);
    return { g, pos, col, vel, life, pa, ca, tex: new THREE.CanvasTexture(c), halo: new THREE.CanvasTexture(hc), next: 0 };
  }, []);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 1 / 30);
    const s = st;
    if (carFx.hit > 0.12 && carFx.v > 6) {
      const n = Math.ceil(carFx.hit * 7);
      // the contact point: the rear wheel on the side that is against the wall
      const src = carFx.wallSide > 0 ? carFx.rl : carFx.rr; // rl sits at local -x, the car's right side
      for (let k = 0; k < n; k++) {
        const i = s.next++ % NS;
        s.pos[i * 3] = src.x + (Math.random() - 0.5) * 0.6;
        s.pos[i * 3 + 1] = src.y + 0.15 + Math.random() * 0.3;
        s.pos[i * 3 + 2] = src.z + (Math.random() - 0.5) * 0.6;
        s.vel[i * 3] = (Math.random() - 0.5) * 7;
        s.vel[i * 3 + 1] = 1.5 + Math.random() * 4.5;
        s.vel[i * 3 + 2] = (Math.random() - 0.5) * 7;
        s.life[i] = 0.5 + Math.random() * 0.4;
      }
    }
    for (let i = 0; i < NS; i++) {
      if (s.life[i] <= 0) {
        s.col[i * 3] = s.col[i * 3 + 1] = s.col[i * 3 + 2] = 0;
        continue;
      }
      s.life[i] -= dt;
      s.vel[i * 3 + 1] -= 14 * dt;
      s.pos[i * 3] += s.vel[i * 3] * dt;
      s.pos[i * 3 + 1] += s.vel[i * 3 + 1] * dt;
      s.pos[i * 3 + 2] += s.vel[i * 3 + 2] * dt;
      const l = Math.max(0, s.life[i]) * 2.2;
      // white-hot at first, then orange as the spark cools
      s.col[i * 3] = 3.6 * l;
      s.col[i * 3 + 1] = (0.9 + 1.5 * l) * l;
      s.col[i * 3 + 2] = 0.15 * l + 0.5 * l * l * l;
    }
    s.pa.needsUpdate = true;
    s.ca.needsUpdate = true;
  });

  return (
    <>
      {/* the glow: the same sparks again, drawn big and soft, so each one has a halo and the
          bloom pass picks them up */}
      <points geometry={st.g} frustumCulled={false}>
        <pointsMaterial size={1.1} map={st.halo} vertexColors transparent opacity={0.45} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </points>
      <points geometry={st.g} frustumCulled={false}>
        <pointsMaterial size={0.22} map={st.tex} vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </points>
    </>
  );
}
