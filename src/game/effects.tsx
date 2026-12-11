"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { carFx } from "./carFx";
import { IS_MOBILE } from "./mobile";

// Drift feedback: dark tyre marks laid down behind the rear wheels, and a
// plume of purple-pink smoke.

const MAX_SEG = 900; // skid segments kept per streak
const STREAKS = 4; // one wide, soft band per tyre, on all four tyres
const STREAK_HALF = 0.19; // half the width of a band: about the width of the tyre
const STREAK_GAP = 0; // each band is centred on its tyre
const OFFSETS = [0, 0, 0, 0];
const TYRE = [0, 1, 2, 3]; // 0 = right rear, 1 = left rear, 2 = right front, 3 = left front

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
      <meshBasicMaterial color="#0a0412" transparent opacity={0.5} toneMapped={false} depthWrite={false} polygonOffset polygonOffsetFactor={-4} />
    </mesh>
  );
}

const N = IS_MOBILE ? 160 : 360; // smoke puffs

/**
 * Drift smoke. Soft round puffs that start small at the tyre, roll up and out as they grow, and
 * fade. Each puff is a screen-facing sprite that has a real size in metres (so it grows), and
 * it fades in with its height above the road, so a puff never shows a hard line where it would
 * cut into the tarmac, and the tyres never look sunk into the ground. Emission follows time,
 * not frames, so it looks the same at 60 or 120 fps.
 */
export function Smoke() {
  const st = useMemo(() => {
    const pos = new Float32Array(N * 3).fill(-9999);
    const size = new Float32Array(N);
    const alpha = new Float32Array(N);
    const vel = new Float32Array(N * 3);
    const life = new Float32Array(N);
    const maxSize = new Float32Array(N);
    const ground = new Float32Array(N);
    const g = new THREE.BufferGeometry();
    const pa = new THREE.BufferAttribute(pos, 3);
    const sa = new THREE.BufferAttribute(size, 1);
    const aa = new THREE.BufferAttribute(alpha, 1);
    for (const a of [pa, sa, aa]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", pa);
    g.setAttribute("aSize", sa);
    g.setAttribute("aAlpha", aa);
    // a puffy, uneven blob: a few overlapping soft discs, so it does not read as a perfect circle
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const x = c.getContext("2d")!;
    const blobs: [number, number, number][] = [
      [64, 64, 46], [46, 70, 30], [82, 58, 32], [66, 84, 26], [60, 44, 28],
    ];
    for (const [bx, by, br] of blobs) {
      const gr = x.createRadialGradient(bx, by, 0, bx, by, br);
      gr.addColorStop(0, "rgba(255,255,255,0.55)");
      gr.addColorStop(0.6, "rgba(255,255,255,0.22)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      x.fillStyle = gr;
      x.fillRect(0, 0, 128, 128);
    }
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTex: { value: tex }, uScale: { value: 600 }, uColor: { value: new THREE.Color("#a98cc4") } },
      vertexShader: /* glsl */ `
        attribute float aSize; attribute float aAlpha; uniform float uScale;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(0.1, -mv.z);
          vAlpha = aAlpha;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex; uniform vec3 uColor; varying float vAlpha;
        void main() {
          float a = texture2D(uTex, gl_PointCoord).a * vAlpha;
          gl_FragColor = vec4(uColor, a);
        }`,
    });
    return { g, pos, size, alpha, vel, life, maxSize, ground, pa, sa, aa, mat, next: 0, carry: 0 };
  }, []);

  useFrame(({ camera, size, gl }, rawDt) => {
    const dt = Math.min(rawDt, 1 / 30);
    const s = st;
    const cam = camera as THREE.PerspectiveCamera;
    s.mat.uniforms.uScale.value = (size.height * gl.getPixelRatio()) / (2 * Math.tan((cam.fov * Math.PI) / 360));
    const emit = carFx.drift > 0.25 && carFx.v > 8;
    if (emit) {
      s.carry += dt * (40 + 70 * Math.min(1, carFx.drift)); // puffs per second, per tyre
      const n = Math.floor(s.carry);
      s.carry -= n;
      const sideways = -carFx.slide; // smoke is thrown to the outside of the slide
      for (const w of [carFx.rl, carFx.rr]) {
        for (let k = 0; k < n; k++) {
          const i = s.next++ % N;
          s.pos[i * 3] = w.x + (Math.random() - 0.5) * 0.35;
          s.pos[i * 3 + 1] = w.y + 0.3;
          s.pos[i * 3 + 2] = w.z + (Math.random() - 0.5) * 0.35;
          s.ground[i] = w.y;
          s.vel[i * 3] = (Math.random() - 0.5) * 0.9 + carFx.axis.x * sideways * 2.2;
          s.vel[i * 3 + 1] = 0.5 + Math.random() * 0.8;
          s.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.9 + carFx.axis.z * sideways * 2.2;
          s.life[i] = 1;
          s.maxSize[i] = 2.6 + Math.random() * 1.8;
        }
      }
    }
    for (let i = 0; i < N; i++) {
      if (s.life[i] <= 0) {
        s.alpha[i] = 0;
        s.size[i] = 0;
        continue;
      }
      s.life[i] -= dt * 0.55;
      const l = Math.max(0, s.life[i]);
      const age = 1 - l;
      // the puff slows as it rises and spreads
      const drag = Math.exp(-1.6 * dt);
      s.vel[i * 3] *= drag;
      s.vel[i * 3 + 1] *= Math.exp(-0.9 * dt);
      s.vel[i * 3 + 2] *= drag;
      s.pos[i * 3] += s.vel[i * 3] * dt;
      s.pos[i * 3 + 1] += s.vel[i * 3 + 1] * dt;
      s.pos[i * 3 + 2] += s.vel[i * 3 + 2] * dt;
      const sz = 0.5 + s.maxSize[i] * Math.sqrt(age);
      s.size[i] = sz;
      // fades in quickly, then out; and fades in with height so it never cuts into the road
      const rise = Math.min(1, Math.max(0, (s.pos[i * 3 + 1] - s.ground[i]) / (sz * 0.55)));
      s.alpha[i] = Math.min(1, age * 6) * l * l * 0.55 * rise;
    }
    s.pa.needsUpdate = true;
    s.sa.needsUpdate = true;
    s.aa.needsUpdate = true;
  });

  return <points geometry={st.g} material={st.mat} frustumCulled={false} renderOrder={3} />;
}

const NS = IS_MOBILE ? 900 : 2000; // sparks

/**
 * Wall sparks, as streaks. Scraping a wall throws a stream of bright streaks along it: each one
 * is a short, thin, camera-facing ribbon lying along the road, hot yellow-white at the head and
 * fading to orange and pink at the tail. They are thrown from along the side of the car that is
 * against the wall, and since the car is moving much faster than they are, they are left strung
 * out behind it in one long glowing trail, like the sparks of a real scrape.
 */
export function Sparks() {
  const st = useMemo(() => {
    const pos = new Float32Array(NS * 4 * 3);
    const col = new Float32Array(NS * 4 * 3);
    const idx: number[] = [];
    for (let i = 0; i < NS; i++) {
      const b = i * 4;
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    const g = new THREE.BufferGeometry();
    const pa = new THREE.BufferAttribute(pos, 3);
    const ca = new THREE.BufferAttribute(col, 3);
    pa.setUsage(THREE.DynamicDrawUsage);
    ca.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", pa);
    g.setAttribute("color", ca);
    g.setIndex(idx);
    return {
      g,
      pos,
      col,
      pa,
      ca,
      p: new Float32Array(NS * 3), // positions
      v: new Float32Array(NS * 3), // velocities
      life: new Float32Array(NS),
      len: new Float32Array(NS),
      wid: new Float32Array(NS),
      next: 0,
      carry: 0,
      fwd: new THREE.Vector3(),
      tmp: new THREE.Vector3(),
      side: new THREE.Vector3(),
      toCam: new THREE.Vector3(),
      a: new THREE.Vector3(),
      b: new THREE.Vector3(),
    };
  }, []);

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 1 / 30);
    const s = st;
    const cam = state.camera.position;
    if (carFx.hit > 0.1 && carFx.v > 6) {
      // thrown from the side of the car against the wall: from the rear tyre to the front one
      const rear = carFx.wallSide > 0 ? carFx.rl : carFx.rr;
      const front = carFx.wallSide > 0 ? carFx.fl : carFx.fr;
      s.fwd.copy(front).sub(rear);
      s.fwd.y = 0;
      s.fwd.normalize();
      // a heavy shower: about 2500 a second at full contact, however fast the frames come
      s.carry += carFx.hit * 2500 * dt;
      const n = Math.floor(s.carry);
      s.carry -= n;
      for (let k = 0; k < n; k++) {
        const i = s.next++ % NS;
        const t = Math.random();
        s.p[i * 3] = rear.x + (front.x - rear.x) * t + s.fwd.z * (Math.random() - 0.5) * 0.2;
        s.p[i * 3 + 1] = rear.y + 0.08 + Math.random() * 0.45;
        s.p[i * 3 + 2] = rear.z + (front.z - rear.z) * t - s.fwd.x * (Math.random() - 0.5) * 0.2;
        // thrown out and up, with a little along the wall, and falling
        s.v[i * 3] = (Math.random() - 0.5) * 2.5 - s.fwd.x * Math.random() * 4;
        s.v[i * 3 + 1] = 0.8 + Math.random() * 3.2;
        s.v[i * 3 + 2] = (Math.random() - 0.5) * 2.5 - s.fwd.z * Math.random() * 4;
        s.life[i] = 0.4 + Math.random() * 0.6;
        // longer streaks the faster the car is going
        s.len[i] = Math.min(7, 0.8 + carFx.v * 0.05 * (0.5 + Math.random()));
        s.wid[i] = 0.016 + Math.random() * 0.03;
      }
    }
    // (the road's direction for the streaks: the way the car points, taken from its tyres)
    s.fwd.copy(carFx.fl).sub(carFx.rl);
    s.fwd.y = 0;
    if (s.fwd.lengthSq() < 1e-6) s.fwd.set(0, 0, -1);
    s.fwd.normalize();
    for (let i = 0; i < NS; i++) {
      const o = i * 12;
      if (s.life[i] <= 0) {
        s.pos.fill(0, o, o + 12);
        continue;
      }
      s.life[i] -= dt;
      s.v[i * 3 + 1] -= 9 * dt;
      s.p[i * 3] += s.v[i * 3] * dt;
      s.p[i * 3 + 1] = Math.max(0.02, s.p[i * 3 + 1] + s.v[i * 3 + 1] * dt);
      s.p[i * 3 + 2] += s.v[i * 3 + 2] * dt;
      // the head, and the tail laid back along the road
      s.a.set(s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2]);
      s.b.copy(s.a).addScaledVector(s.fwd, -s.len[i]);
      // a ribbon that faces the camera, along the streak
      s.tmp.copy(s.a).sub(s.b).normalize();
      s.toCam.copy(cam).sub(s.a);
      s.side.crossVectors(s.tmp, s.toCam).normalize().multiplyScalar(s.wid[i]);
      const l = Math.max(0, s.life[i]) * 2.4;
      const q = s.pos;
      q[o] = s.a.x - s.side.x; q[o + 1] = s.a.y - s.side.y; q[o + 2] = s.a.z - s.side.z;
      q[o + 3] = s.a.x + s.side.x; q[o + 4] = s.a.y + s.side.y; q[o + 5] = s.a.z + s.side.z;
      q[o + 6] = s.b.x - s.side.x * 0.15; q[o + 7] = s.b.y - s.side.y * 0.15; q[o + 8] = s.b.z - s.side.z * 0.15;
      q[o + 9] = s.b.x + s.side.x * 0.15; q[o + 10] = s.b.y + s.side.y * 0.15; q[o + 11] = s.b.z + s.side.z * 0.15;
      // white-hot yellow at the head, orange and pink down the tail
      const c = s.col;
      const hr = 4.2 * l, hg = 2.8 * l, hb = 0.9 * l;
      const tr = 1.9 * l, tg = 0.5 * l, tb = 0.6 * l;
      c[o] = c[o + 3] = hr; c[o + 1] = c[o + 4] = hg; c[o + 2] = c[o + 5] = hb;
      c[o + 6] = c[o + 9] = tr; c[o + 7] = c[o + 10] = tg; c[o + 8] = c[o + 11] = tb;
    }
    s.pa.needsUpdate = true;
    s.ca.needsUpdate = true;
  });

  return (
    <mesh geometry={st.g} frustumCulled={false} renderOrder={6}>
      <meshBasicMaterial
        vertexColors
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}
