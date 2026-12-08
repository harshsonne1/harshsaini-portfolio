"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { DUSK, PALETTE, SUN_DIR, liveSun } from "./palette";
import { cityLook, menuLook, mood } from "./mood";
import { CURB_W, WALL_AT } from "./physics";
import { Hills, Landmarks, landmarkSites } from "./art";
import { KitDressing } from "./kit";
import { addRim } from "./rim";
import {
  ROAD_HALF_WIDTH,
  buildRibbon,
  buildWall,
  makeSample,
  type Track,
} from "./track";
import { paint, prep, profile, triangles } from "./geom";
import {
  SEA_Y,
  buildTerrain,
  mulberry32,
  shoreWidth,
  trackBounds,
  GROUND_DROP,
} from "./worldgen";

import { Bridge } from "./bridge";
import { Tunnel } from "./tunnel";
import { City } from "./city";
import { chunkedInstances } from "./chunks";

export const GANTRY_S = 44;

const UP = new THREE.Vector3(0, 1, 0);
/** A colour pushed past 1.0 so the bloom pass treats it as a light source. */
const hdr = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k);
const pair = (a: string, b: string) => [new THREE.Color(a), new THREE.Color(b)] as const;


// ---------------------------------------------------------------- helpers

function instanced(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  mats: THREE.Matrix4[],
  cols?: THREE.Color[],
) {
  return chunkedInstances(geo, mat, mats, cols);
}

const _qa = new THREE.Quaternion();
const _lean = new THREE.Vector3(1, 0, 0);
/** Like compose, but the tree also leans: tilt is a rotation (radians) away from upright. */
function composeLean(x: number, y: number, z: number, yaw: number, tilt: number, sxz: number, sy: number) {
  _p.set(x, y, z);
  _q.setFromAxisAngle(UP, yaw);
  _qa.setFromAxisAngle(_lean, tilt);
  _q.multiply(_qa);
  _s.set(sxz, sy, sxz);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
function compose(
  x: number,
  y: number,
  z: number,
  yaw: number,
  sx: number,
  sy = sx,
  sz = sx,
) {
  _p.set(x, y, z);
  _q.setFromAxisAngle(UP, yaw);
  _s.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

/** Basis that puts local +z facing back down the road (towards the driver). */
function roadBasis(r: THREE.Vector3, t: THREE.Vector3) {
  return new THREE.Matrix4().makeBasis(r, UP, t.clone().negate());
}

// ------------------------------------------------------- sky, sun and sea

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const SKY_FRAG = /* glsl */ `
  uniform vec3 uHorizon; uniform vec3 uMid; uniform vec3 uMid2; uniform vec3 uTop;
  uniform vec3 uGlow; uniform vec3 uSun; uniform float uStars; uniform float uMenu;
  varying vec3 vDir;
  float hash3(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    // a hot band hugging the horizon, then magenta, then deep indigo overhead
    // the whole gradient lives in the first ~half of the sky, so it is all in frame:
    // peach, hot pink, magenta, plum, then deep violet near the top of the screen
    vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.15, h));
    col = mix(col, uMid2, smoothstep(0.1, 0.27, h));
    col = mix(col, uTop, smoothstep(0.22, 0.44, h));
    col += uGlow * pow(1.0 - h, 14.0) * 0.3;
    float sd = max(dot(d, uSun), 0.0);
    col += uGlow * (pow(sd, 6.0) * 0.12 + pow(sd, 28.0) * 0.6);
    // on the menu the sun burns: a wide red-orange halo hugging the disc
    col += uGlow * uMenu * (pow(sd, 26.0) * 0.45 + pow(sd, 130.0) * 1.0 + pow(sd, 600.0) * 1.8);
    // stars: a sparse hashed grid, only in the upper sky, fading in as it darkens
    // each star is a small soft dot inside its cell, not a whole hard-edged cell, so
    // stars do not crawl and flicker as the view turns
    vec3 q = d * 190.0;
    vec3 cell = floor(q);
    float n = hash3(cell);
    // on the menu there are more stars, right down to the horizon
    float star = step(mix(0.9962, 0.985, uMenu), n) * smoothstep(0.5, 0.12, length(fract(q) - 0.5)) * smoothstep(mix(0.22, 0.02, uMenu), mix(0.6, 0.3, uMenu), h);
    col += vec3(1.0, 0.92, 1.0) * star * (0.35 + 0.65 * fract(n * 91.7)) * uStars;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

export function Sky() {
  const ref = useRef<THREE.Mesh>(null);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        uniforms: {
          uHorizon: { value: new THREE.Color(PALETTE.horizon) },
          uMid: { value: new THREE.Color(PALETTE.skyMid) },
          uMid2: { value: new THREE.Color(PALETTE.skyMid2) },
          uTop: { value: new THREE.Color(PALETTE.skyTop) },
          uGlow: { value: new THREE.Color(PALETTE.sunGlow) },
          uSun: { value: new THREE.Vector3(...SUN_DIR) },
          uStars: { value: 0.4 },
          uMenu: { value: 0 },
        },
      }),
    [],
  );
  const cols = useMemo(
    () => ({
      h: pair(PALETTE.horizon, DUSK.horizon),
      m: pair(PALETTE.skyMid, DUSK.skyMid),
      m2: pair(PALETTE.skyMid2, DUSK.skyMid2),
      t: pair(PALETTE.skyTop, DUSK.skyTop),
      g: pair(PALETTE.sunGlow, DUSK.sunGlow),
    }),
    [],
  );
  useFrame(({ camera }) => {
    ref.current?.position.copy(camera.position);
    const u = mat.uniforms;
    u.uHorizon.value.copy(cols.h[0]).lerp(cols.h[1], mood.t);
    u.uMid.value.copy(cols.m[0]).lerp(cols.m[1], mood.t);
    u.uMid2.value.copy(cols.m2[0]).lerp(cols.m2[1], mood.t);
    u.uTop.value.copy(cols.t[0]).lerp(cols.t[1], mood.t);
    u.uGlow.value.copy(cols.g[0]).lerp(cols.g[1], mood.t);
    u.uSun.value.set(liveSun[0], liveSun[1] - mood.t * 0.32, liveSun[2]).normalize();
    u.uStars.value = 0.45 + 0.55 * mood.t;
    const M = Math.max(menuLook.t, cityLook.t);
    u.uMenu.value = M;
    // (same colours as the game, just darker, with more stars)
    if (M > 0) {
      const k = 1 - 0.5 * M;
      u.uHorizon.value.multiplyScalar(k);
      u.uMid.value.multiplyScalar(k);
      u.uMid2.value.multiplyScalar(k);
      u.uTop.value.multiplyScalar(k);
      u.uStars.value += 1.3 * M;
    }
  });
  return (
    <mesh ref={ref} renderOrder={-3} frustumCulled={false} material={mat}>
      <sphereGeometry args={[2000, 24, 16]} />
    </mesh>
  );
}

const SUN_FRAG = /* glsl */ `
  uniform vec3 uTop; uniform vec3 uBottom; uniform float uSlat;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv - 0.5;
    if (length(p) > 0.5) discard;
    float y = vUv.y;
    // retro slats cut into the lower half, thicker towards the bottom (none on the menu)
    if (y < 0.5 && fract(y * 16.0) < (0.5 - y) * 1.5 * uSlat) discard;
    vec3 col = mix(uBottom, uTop, smoothstep(0.1, 0.9, y));
    // pushed past 1.0 so it blooms into a white-hot disc
    gl_FragColor = vec4(col * 1.7, 1.0);
    #include <colorspace_fragment>
  }
`;

export function Sun() {
  const ref = useRef<THREE.Mesh>(null);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: SUN_FRAG,
        depthWrite: false,
        uniforms: {
          uTop: { value: new THREE.Color(PALETTE.sunTop) },
          uBottom: { value: new THREE.Color(PALETTE.sunBottom) },
          uSlat: { value: 1 },
        },
      }),
    [],
  );
  const halo = useRef<THREE.Mesh>(null);
  const haloMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `varying vec2 vUv; uniform float uA;
          void main(){ float r = length(vUv - 0.5) * 2.0; float a = exp(-3.2 * r * r) * (1.0 - smoothstep(0.7, 1.0, r));
            gl_FragColor = vec4(vec3(1.0, 0.55, 0.45) * a * uA * 0.7, 1.0); }`,
        uniforms: { uA: { value: 0 } },
      }),
    [],
  );
  useFrame(({ camera }) => {
    const m = ref.current;
    if (!m) return;
    // the menu: a bigger, hotter sun with a fiery halo
    const M = menuLook.t;
    m.scale.setScalar(1 + 0.9 * M);
    haloMat.uniforms.uA.value = M;
    m.position
      .set(liveSun[0], liveSun[1] - mood.t * 0.32, liveSun[2])
      .normalize()
      .multiplyScalar(1900)
      .add(camera.position);
    m.quaternion.copy(camera.quaternion);
    if (halo.current) {
      halo.current.visible = M > 0.01;
      halo.current.position.copy(m.position);
      halo.current.quaternion.copy(m.quaternion);
      halo.current.scale.setScalar(1 + 0.9 * M);
    }
  });
  return (
    <>
      <mesh ref={halo} renderOrder={-3} frustumCulled={false} material={haloMat}>
        <circleGeometry args={[760, 48]} />
      </mesh>
      <mesh ref={ref} renderOrder={-2} frustumCulled={false} material={mat}>
        <circleGeometry args={[300, 48]} />
      </mesh>
    </>
  );
}

const SEA_FRAG = /* glsl */ `
  uniform vec3 uNear; uniform vec3 uMid; uniform vec3 uFog; uniform vec3 uGlow;
  uniform vec2 uSunXZ; uniform float uTime;
  varying vec3 vWorld;
  void main() {
    vec2 rel = vWorld.xz - cameraPosition.xz;
    float dist = length(rel);
    vec3 col = mix(uNear, uMid, smoothstep(0.0, 260.0, dist));
    float w = sin(vWorld.x * 0.35 + uTime * 0.8) * sin(vWorld.z * 0.3 - uTime * 0.6);
    col += uNear * 0.4 * w * (1.0 - smoothstep(0.0, 220.0, dist));
    // glitter path under the sun
    float sd = max(dot(normalize(rel), uSunXZ), 0.0);
    float path = pow(sd, 22.0) * smoothstep(70.0, 520.0, dist);
    float glint = step(0.6, 0.5 + 0.5 * sin(dist * 0.12 + w * 2.0 - uTime * 1.4));
    col += uGlow * path * (0.3 + 0.7 * glint);
    col = mix(col, uFog, smoothstep(260.0, 950.0, dist));
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

export function Sea() {
  const ref = useRef<THREE.Mesh>(null);
  const mat = useMemo(() => {
    const xz = new THREE.Vector2(liveSun[0], liveSun[2]).normalize();
    return new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: SEA_FRAG,
      uniforms: {
        uNear: { value: new THREE.Color(PALETTE.seaNear) },
        uMid: { value: new THREE.Color(PALETTE.seaMid) },
        uFog: { value: new THREE.Color(PALETTE.fog) },
        uGlow: { value: new THREE.Color(PALETTE.sunGlow) },
        uSunXZ: { value: xz },
        uTime: { value: 0 },
      },
    });
  }, []);
  const cols = useMemo(
    () => ({
      n: pair(PALETTE.seaNear, DUSK.seaNear),
      m: pair(PALETTE.seaMid, DUSK.seaMid),
      f: pair(PALETTE.fog, DUSK.fog),
      g: pair(PALETTE.sunGlow, DUSK.sunGlow),
    }),
    [],
  );
  useFrame(({ camera, clock }) => {
    const m = ref.current;
    if (!m) return;
    m.position.set(camera.position.x, SEA_Y, camera.position.z);
    const u = mat.uniforms;
    u.uTime.value = clock.elapsedTime;
    u.uNear.value.copy(cols.n[0]).lerp(cols.n[1], mood.t);
    u.uMid.value.copy(cols.m[0]).lerp(cols.m[1], mood.t);
    u.uFog.value.copy(cols.f[0]).lerp(cols.f[1], mood.t);
    u.uGlow.value.copy(cols.g[0]).lerp(cols.g[1], mood.t).multiplyScalar(1 - mood.t * 0.6);
    u.uSunXZ.value.set(liveSun[0], liveSun[2]).normalize();
    // the menu and the city stretches: the same water, just darker
    const M = Math.max(menuLook.t, cityLook.t);
    if (M > 0) {
      const k = 1 - 0.5 * M;
      u.uNear.value.multiplyScalar(k);
      u.uMid.value.multiplyScalar(k);
      u.uFog.value.multiplyScalar(k);
    }
  });
  return (
    <mesh
      ref={ref}
      rotation-x={-Math.PI / 2}
      frustumCulled={false}
      material={mat}
    >
      <planeGeometry args={[6000, 6000]} />
    </mesh>
  );
}

// --------------------------------------------------------- road and ground

export function Terrain({ track }: { track: Track }) {
  const geo = useMemo(() => buildTerrain(track), [track]);
  return (
    <mesh geometry={geo}>
      <meshStandardMaterial vertexColors flatShading roughness={1} />
    </mesh>
  );
}

function haloTexture() {
  // a soft bell curve, brightest at the tube and fading smoothly inwards
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 4;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 128, 0);
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const v = Math.exp(-Math.pow((t - 0.5) * 2, 2) * 3.2);
    const k = Math.round(v * 255);
    grad.addColorStop(t, `rgb(${k},${k},${k})`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 4);
  return new THREE.CanvasTexture(c);
}

/** Tarmac with some life in it: fine grain, two slightly darker, polished wheel
 *  tracks, a few patched squares and hairline cracks, and the edges a little darker
 *  where the kerbs shade them. One tile spans the road's width and ROAD_TILE metres
 *  along it. */
const ROAD_TILE = 24;
function roadTexture() {
  const W = 512;
  const H = 768;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const rnd = mulberry32(99);
  g.fillStyle = PALETTE.road;
  g.fillRect(0, 0, W, H);
  // broad, slow tonal drift, so the surface is never one flat colour
  for (let i = 0; i < 26; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const r = 70 + rnd() * 150;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const dark = rnd() < 0.55;
    gr.addColorStop(0, dark ? "rgba(10,4,20,0.16)" : "rgba(120,70,130,0.07)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // two polished wheel tracks, running the length of the road
  for (const cx of [0.31, 0.69]) {
    const gr = g.createLinearGradient((cx - 0.12) * W, 0, (cx + 0.12) * W, 0);
    gr.addColorStop(0, "rgba(0,0,0,0)");
    gr.addColorStop(0.5, "rgba(14,6,28,0.22)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr;
    g.fillRect((cx - 0.12) * W, 0, 0.24 * W, H);
  }
  // darker where the kerbs shade the edges
  for (const [x0, x1, a0, a1] of [[0, 0.1, 0.35, 0], [0.9, 1, 0, 0.35]] as const) {
    const gr = g.createLinearGradient(x0 * W, 0, x1 * W, 0);
    gr.addColorStop(0, `rgba(8,2,18,${a0})`);
    gr.addColorStop(1, `rgba(8,2,18,${a1})`);
    g.fillStyle = gr;
    g.fillRect(x0 * W, 0, (x1 - x0) * W, H);
  }
  // patched squares
  for (let i = 0; i < 7; i++) {
    const w = 60 + rnd() * 120;
    const h = 40 + rnd() * 90;
    const x = 40 + rnd() * (W - 80 - w);
    const y = rnd() * (H - h);
    g.fillStyle = rnd() < 0.5 ? "rgba(8,3,16,0.18)" : "rgba(110,70,120,0.07)";
    g.fillRect(x, y, w, h);
    g.strokeStyle = "rgba(6,2,12,0.35)";
    g.lineWidth = 1.2;
    g.strokeRect(x, y, w, h);
  }
  // hairline cracks
  g.lineCap = "round";
  for (let i = 0; i < 14; i++) {
    let x = 30 + rnd() * (W - 60);
    let y = rnd() * H;
    g.strokeStyle = "rgba(6,2,12,0.5)";
    g.lineWidth = 0.8 + rnd() * 0.8;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 7; k++) {
      x += (rnd() - 0.5) * 26;
      y += 10 + rnd() * 22;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // fine grain
  const img = g.getImageData(0, 0, W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 20;
    img.data[i] += n;
    img.data[i + 1] += n * 0.8;
    img.data[i + 2] += n * 1.1;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 1 / ROAD_TILE);
  t.anisotropy = 8;
  return t;
}

const CURB = 0.4; // height of the kerb blocks the neon tube runs along

export function Road({ track }: { track: Track }) {
  const g = useMemo(() => {
    const tube = ROAD_HALF_WIDTH + CURB_W * 0.4; // the tube runs along the top of the kerb blocks
    return {
      road: buildRibbon(track, ROAD_HALF_WIDTH, 0.02),
      verge: buildRibbon(track, WALL_AT + 0.9, -0.03),
      halo: haloTexture(),
      tarmac: roadTexture(),
      // a faint spill of light onto the tarmac beside each tube
      haloL: buildRibbon(track, 1.9, 0.04, -(ROAD_HALF_WIDTH + 0.1)),
      haloR: buildRibbon(track, 1.9, 0.04, ROAD_HALF_WIDTH + 0.1),
      // thin glowing tube: a hot core inside a slim coloured band
      bandL: buildRibbon(track, 0.17, CURB + 0.005, -tube),
      bandR: buildRibbon(track, 0.17, CURB + 0.005, tube),
      coreL: buildRibbon(track, 0.07, CURB + 0.01, -tube),
      coreR: buildRibbon(track, 0.07, CURB + 0.01, tube),
    };
  }, [track]);

  return (
    <group>
      <mesh geometry={g.verge}>
        <meshBasicMaterial color={PALETTE.verge} />
      </mesh>
      <mesh geometry={g.road}>
        <meshBasicMaterial map={g.tarmac} />
      </mesh>
      {[g.haloL, g.haloR].map((m, i) => (
        <mesh key={i} geometry={m} renderOrder={2}>
          <meshBasicMaterial
            map={g.halo}
            color={hdr("#ff5a9a", 0.62)}
            blending={THREE.AdditiveBlending}
            transparent
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      ))}
      {[g.bandL, g.bandR].map((m, i) => (
        <mesh key={i} geometry={m} renderOrder={3}>
          <meshBasicMaterial color={hdr("#ff6a2a", 2.6)} toneMapped={false} />
        </mesh>
      ))}
      {[g.coreL, g.coreR].map((m, i) => (
        <mesh key={i} geometry={m} renderOrder={4}>
          <meshBasicMaterial color={hdr("#fff1de", 4.4)} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

// ----------------------------------------------------------- bend chevrons

function chevronTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 160;
  const g = c.getContext("2d")!;
  g.lineJoin = "round";
  g.lineCap = "round";
  g.shadowColor = "#ff9d00";
  g.shadowBlur = 22;
  g.strokeStyle = PALETTE.chevronGlow;
  g.lineWidth = 26;
  for (const x0 of [58, 128]) {
    g.beginPath();
    g.moveTo(x0, 32);
    g.lineTo(x0 + 58, 80);
    g.lineTo(x0, 128);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function Chevrons({ track }: { track: Track }) {
  const obj = useMemo(() => {
    const sample = makeSample();
    const signs: THREE.Matrix4[] = [];
    const posts: THREE.Matrix4[] = [];
    const sc = new THREE.Vector3();
    for (let s = 20; s < track.length - 20; s += 9) {
      if (track.tunnelAt(s) > 0.02) continue;
      const k = track.curvatureAt(s);
      if (Math.abs(k) < 0.0042) continue;
      track.sample(s, sample);
      const side = Math.sign(k); // outside of the bend
      const lat = side * (WALL_AT + 1.4);
      const base = sample.p.clone().addScaledVector(sample.r, lat);
      const b = roadBasis(sample.r, sample.t);
      // left bends mirror the arrow
      b.multiply(new THREE.Matrix4().makeScale(-side, 1, 1));
      const sign = b.clone().setPosition(base.x, base.y + 1.9, base.z);
      sc.set(1, 1, 1);
      signs.push(sign);
      posts.push(compose(base.x, base.y + 0.75, base.z, 0, 0.1, 1.5, 0.1));
    }
    const signMesh = instanced(
      new THREE.PlaneGeometry(3.4, 2.1),
      new THREE.MeshBasicMaterial({
        map: chevronTexture(),
        color: hdr("#ffffff", 2),
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
      signs,
    );
    const postMesh = instanced(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: "#1a0a30" }),
      posts,
    );
    const grp = new THREE.Group();
    grp.add(signMesh, postMesh);
    return grp;
  }, [track]);
  return <primitive object={obj} />;
}

// ------------------------------------------------------ roadside scenery

/** One broad, folded palm leaf running out along +x: it rises off the crown, arches
 *  over and droops at the tip, with a keel down the middle and a pointed end. Drawn
 *  from both sides, so it is solid from any angle. */
function palmLeaf(len: number, halfWidth: number, droop: number) {
  const N = 5;
  const v: number[] = [];
  const row = (t: number) => {
    const x = len * t;
    const y = 1.15 * len * 0.22 * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5) - droop * t * t * len * 0.45;
    const w = halfWidth * Math.pow(Math.sin(Math.PI * (0.12 + 0.88 * t * 0.97)), 0.7) * (t > 0.97 ? 0 : 1);
    const lift = 0.2 * w; // the keel stands proud of the edges
    return { x, y, w, lift };
  };
  const tri = (a: number[], b: number[], c: number[]) => {
    v.push(...a, ...b, ...c); // front
    v.push(...a, ...c, ...b); // and back
  };
  for (let i = 0; i < N; i++) {
    const r0 = row(i / N);
    const r1 = row((i + 1) / N);
    const L0 = [r0.x, r0.y - 0.0, -r0.w];
    const M0 = [r0.x, r0.y + r0.lift, 0];
    const R0 = [r0.x, r0.y - 0.0, r0.w];
    const L1 = [r1.x, r1.y, -r1.w];
    const M1 = [r1.x, r1.y + r1.lift, 0];
    const R1 = [r1.x, r1.y, r1.w];
    tri(L0, M0, M1);
    tri(L0, M1, L1);
    tri(M0, R0, R1);
    tri(M0, R1, M1);
  }
  return triangles(v);
}

function palmGeometry() {
  const rnd = mulberry32(7);
  // a thicker trunk with a gentle lean, and a rounded crown knot where the leaves meet
  const trunk = new THREE.CylinderGeometry(0.22, 0.42, 7, 6, 5);
  trunk.translate(0, 3.5, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / 7;
    pos.setX(i, pos.getX(i) + t * t * 1.3);
  }
  const parts: THREE.BufferGeometry[] = [prep(trunk, PALETTE.palmTrunk)];
  const knot = new THREE.IcosahedronGeometry(0.62, 0);
  knot.scale(1, 0.8, 1);
  knot.translate(1.3, 7.05, 0);
  parts.push(prep(knot, "#3a1426"));
  // the leaves alternate warm red-brown with near-black plum, which is what gives the
  // crown its chunky, shaded look once the sun hits it
  const tones = ["#6a2a26", "#2a1a30", "#5a2024", "#38203a"];
  const COUNT = 11;
  for (let i = 0; i < COUNT; i++) {
    const high = i % 3 === 0; // a few leaves stand up, the rest arch out and hang
    const f = palmLeaf(3.0 + rnd() * 0.6, 1.5 + rnd() * 0.35, high ? 1.2 : 2.3 + rnd() * 0.8);
    f.rotateZ(high ? 0.75 + rnd() * 0.3 : 0.12 + rnd() * 0.25);
    f.rotateY((i / COUNT) * Math.PI * 2 + rnd() * 0.4);
    f.translate(1.3, 7.05, 0);
    parts.push(paint(f, tones[i % tones.length]));
  }
  return mergeGeometries(parts, false)!;
}

function hutGeometry() {
  const body = new THREE.BoxGeometry(5.2, 3, 5.2);
  body.translate(0, 1.5, 0);
  const roof = new THREE.ConeGeometry(4.6, 2.6, 4, 1);
  roof.rotateY(Math.PI / 4);
  roof.translate(0, 3 + 1.3, 0);
  const door = new THREE.BoxGeometry(1.1, 1.9, 0.1);
  door.translate(0, 0.95, 2.62);
  return mergeGeometries(
    [prep(body, PALETTE.hutBody), prep(roof, "#c9c9c9"), prep(door, "#12081f")],
    false,
  )!;
}

function windowGeometry() {
  const wins: THREE.BufferGeometry[] = [];
  for (const [x, y, z, ry] of [
    [-1.3, 1.9, 2.63, 0],
    [1.3, 1.9, 2.63, 0],
    [-1.3, 1.9, -2.63, Math.PI],
    [1.3, 1.9, -2.63, Math.PI],
  ]) {
    const g = new THREE.PlaneGeometry(0.9, 0.9);
    g.rotateY(ry);
    g.translate(x, y, z);
    wins.push(prep(g, "#ffffff"));
  }
  return mergeGeometries(wins, false)!;
}

function windowTexture() {
  const rnd = mulberry32(21);
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#07030f";
  g.fillRect(0, 0, 64, 128);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 4; col++) {
      if (rnd() < 0.55) {
        g.fillStyle = rnd() < 0.7 ? PALETTE.windowWarm : PALETTE.windowPink;
        g.fillRect(col * 16 + 3, row * 16 + 4, 10, 8);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}


/** The palm from the supplied model, with its 4x4 palette recoloured to dusk. */
function palmPalette() {
  const colors = Array(16).fill("#3a1222");
  colors[4] = "#240c1c"; // dark teal  -> near-black maroon
  colors[8] = "#3a1222"; // dark green -> deep maroon
  colors[12] = "#5c1c34"; // green     -> lighter maroon
  colors[14] = "#d0403a"; // red-orange
  colors[15] = "#b8486a"; // red        -> pink trunk
  colors[9] = "#b8486a";
  const c = document.createElement("canvas");
  c.width = c.height = 4;
  const g = c.getContext("2d")!;
  colors.forEach((hex: string, i: number) => {
    g.fillStyle = hex;
    g.fillRect(i % 4, Math.floor(i / 4), 1, 1);
  });
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

useGLTF.preload("/models/palm.glb");

/** Shared clock for the wind sway. */
const windTime = { value: 0 };

export function Roadside({ track, menu = false }: { track: Track; menu?: boolean }) {
  const palm = useGLTF("/models/palm.glb");
  const group = useMemo(() => {
    const rnd = mulberry32(1337);
    const sample = makeSample();
    const grp = new THREE.Group();

    // palms, huts
    const palms: THREE.Matrix4[] = [];
    const palmCols: THREE.Color[] = [];
    const huts: THREE.Matrix4[] = [];
    const hutCols: THREE.Color[] = [];
    const winCols: THREE.Color[] = [];
    const roofCols = ["#c03a98", "#ff6a3d", "#7a4bff", "#e0457b"].map(
      (h) => new THREE.Color(h),
    );
    const near = (s: number) => Math.abs(s - GANTRY_S) < 30;

    const sites = landmarkSites(track, GANTRY_S);
    for (let s = 6; s < track.length; s += 14 + rnd() * 16) {
      if (near(s) || track.bridgeAt(s) > 0.02 || track.tunnelAt(s) > 0.02 || track.cityAt(s) > 0.02) continue;
      const D = shoreWidth(s);
      track.sample(s, sample);
      for (const side of [-1, 1]) {
        const blocked = sites.some((q) => q.side === side && Math.abs(q.s - s) < 17);
        if (rnd() < 0.72 && D > 15 && !blocked) {
          const off = WALL_AT + 1.3 + rnd() * Math.max(0.5, D - WALL_AT - 4.5);
          const p = sample.p.clone().addScaledVector(sample.r, side * off);
          // every palm is a little different: taller or squatter, wider or narrower in the
          // crown, leaning one way or another, and a slightly different colour
          const sc = 2.0 + rnd() * 1.2;
          const tall = 0.78 + rnd() * 0.6;
          const wide = 0.82 + rnd() * 0.42;
          palms.push(composeLean(p.x, p.y - GROUND_DROP, p.z, rnd() * 6.28, (rnd() - 0.3) * 0.2, sc * wide, sc * tall));
          palmCols.push(new THREE.Color(0.8 + rnd() * 0.25, 0.72 + rnd() * 0.3, 0.7 + rnd() * 0.25));
        }
      }
    }

    // huts cluster where the land is wide enough
    for (let s = 60; s < track.length - 60; s += 26 + rnd() * 40) {
      if (near(s)) continue;
      const D = shoreWidth(s);
      if (D < 1e9) continue; // buildings come from the Landmarks module now
      track.sample(s, sample);
      const side = rnd() < 0.5 ? -1 : 1;
      const off = WALL_AT + 6 + rnd() * Math.max(0, D - WALL_AT - 11);
      const p = sample.p.clone().addScaledVector(sample.r, side * off);
      // face the road
      const yaw = Math.atan2(-side * sample.r.x, -side * sample.r.z);
      huts.push(compose(p.x, p.y - GROUND_DROP, p.z, yaw, 1.3 + rnd() * 0.5));
      hutCols.push(roofCols[Math.floor(rnd() * roofCols.length)]);
      winCols.push(hdr(rnd() < 0.7 ? PALETTE.windowWarm : PALETTE.windowPink, 1.9));
    }

    // The palm is the supplied coconut-palm model (trunk, crown, leaves, stems, coconuts).
    // Its materials are ordinary standard materials, so the sun, the sky light and the
    // ambient light fall on it exactly as they do on the rest of the world; each one also
    // gets the warm rim light, a faint glow so it never goes fully black, a slight dusk tint,
    // and a slow, low sway as if a breeze is blowing.
    const TINT: Record<string, string> = {
      palm02: "#8c6c80", // the bark
      "palm top": "#8c6c80",
      palm_top: "#8c6c80",
      coconut_palm_leaf: "#80706a", // the leaves
      frond_stem: "#8c7c68",
      coconut_2: "#8c6c58",
    };
    const keep: THREE.Object3D[] = [];
    palm.scene.traverse((o) => {
      const src = o as THREE.Mesh;
      if (!src.isMesh) return;
      const base = src.material as THREE.MeshStandardMaterial;
      if (base.name === "coconut_2") return; // the coconuts are tiny at any distance: skip them
      const mat = addRim(
        new THREE.MeshStandardMaterial({
          map: base.map,
          emissiveMap: base.map,
          emissive: new THREE.Color(1, 1, 1),
          emissiveIntensity: 0.015,
          color: new THREE.Color(TINT[base.name] ?? "#d8c0c8"),
          alphaTest: base.alphaTest > 0 ? base.alphaTest : 0,
          // leaf edges are smoothed by the multisampling, so they do not crawl and sparkle
          alphaToCoverage: base.alphaTest > 0,
          side: THREE.DoubleSide,
          roughness: 1,
          metalness: 0,
        }),
        "#ff6a38",
        0.2,
        3.5,
      );
      const rimCompile = mat.onBeforeCompile;
      mat.onBeforeCompile = (shader, renderer) => {
        rimCompile.call(mat, shader, renderer);
        shader.uniforms.uTime = windTime;
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nuniform float uTime;")
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
            {
              float h = clamp(position.y / 3.4, 0.0, 1.0);
              float hh = h * h;
              float ph = uTime * 0.85 + instanceMatrix[3].x * 0.021 + instanceMatrix[3].z * 0.034;
              transformed.x += sin(ph) * 0.07 * hh + sin(ph * 2.3 + position.z * 1.7) * 0.02 * hh;
              transformed.z += cos(ph * 0.8) * 0.05 * hh;
              transformed.y += sin(ph * 1.9 + position.x * 2.0) * 0.015 * h;
            }`,
          );
      };
      mat.customProgramCacheKey = () => `palm-wind-${base.name}`;
      const mesh = instanced(src.geometry, mat, palms, palmCols);
      keep.push(mesh); // the main menu shows the palms and nothing else built
      grp.add(mesh);
    });
    grp.userData.keep = keep;

    const hutMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.9,
    });
    grp.add(instanced(hutGeometry(), hutMat, huts, hutCols));
    grp.add(
      instanced(
        windowGeometry(),
        new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
        huts,
        winCols,
      ),
    );

    // seaside towers, only where the land is wide
    const winTex = windowTexture();
    const towerMat = new THREE.MeshStandardMaterial({
      color: PALETTE.towerBody,
      emissive: "#ffffff",
      emissiveMap: winTex,
      emissiveIntensity: 1.8,
      flatShading: true,
      roughness: 0.8,
    });
    const placed: THREE.Vector3[] = [];
    for (let s = 90; s < track.length - 60 && placed.length < 0; s += 6) {
      if (near(s) || shoreWidth(s) < 31) continue;
      track.sample(s, sample);
      const side = rnd() < 0.5 ? -1 : 1;
      const w = 8 + rnd() * 3;
      const h = 38 + rnd() * 48;
      const p = sample.p.clone().addScaledVector(sample.r, side * (WALL_AT + 5 + w / 2));
      if (placed.some((q) => q.distanceTo(p) < 80)) continue;
      placed.push(p);
      const geo = new THREE.BoxGeometry(w, h, w);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (w / 8), uv.getY(i) * (h / 16));
      }
      const m = new THREE.Mesh(geo, towerMat);
      m.position.set(p.x, p.y - GROUND_DROP + h / 2, p.z);
      m.rotation.y = Math.atan2(sample.t.x, sample.t.z);
      grp.add(m);
      // glowing crown
      const crown = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.4, 0.6, w + 0.4),
        new THREE.MeshBasicMaterial({ color: hdr(PALETTE.edgeA, 2.4), toneMapped: false }),
      );
      crown.position.set(p.x, p.y - GROUND_DROP + h, p.z);
      crown.rotation.y = m.rotation.y;
      grp.add(crown);
    }
    return grp;
  }, [track, palm]);

  useFrame(({ clock }) => {
    windTime.value = clock.elapsedTime;
  });

  // on the main menu only the palms stay: no huts, towers or buildings
  useEffect(() => {
    group.children.forEach((ch) => {
      ch.visible = !menu || (group.userData.keep as THREE.Object3D[]).includes(ch);
    });
  }, [group, menu]);

  return <primitive object={group} />;
}

// --------------------------------------------------------- balloons, boats

function balloonGeometry(a: string, b: string) {
  const g = new THREE.SphereGeometry(1, 10, 8);
  g.scale(1, 1.25, 1);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const ca = new THREE.Color(a);
  const cb = new THREE.Color(b);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < 0) {
      const k = 0.55 + 0.45 * (1 + y / 1.25);
      pos.setX(i, pos.getX(i) * k);
      pos.setZ(i, pos.getZ(i) * k);
    }
    const band = Math.floor(((y + 1.25) / 2.5) * 6);
    const c = band % 2 ? cb : ca;
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export function Balloons({ track }: { track: Track }) {
  const items = useMemo(() => {
    const rnd = mulberry32(99);
    const bb = trackBounds(track, 260);
    const palette = PALETTE.balloon;
    const geos = palette.map((c, i) =>
      balloonGeometry(c, i % 2 ? "#ffe9f5" : "#2a1148"),
    );
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.8,
    });
    const flame = new THREE.MeshBasicMaterial({ color: "#ffb347", toneMapped: false });
    const basketMat = new THREE.MeshStandardMaterial({ color: "#5a2a4a", flatShading: true });
    return Array.from({ length: 14 }, (_, i) => {
      const size = 7 + rnd() * 6;
      const g = new THREE.Group();
      g.add(new THREE.Mesh(geos[i % geos.length], mat));
      const basket = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 0.55), basketMat);
      basket.position.y = -1.9;
      const fl = new THREE.Mesh(new THREE.SphereGeometry(0.14, 6, 4), flame);
      fl.position.y = -1.35;
      g.add(basket, fl);
      g.scale.setScalar(size);
      g.position.set(
        bb.minX + rnd() * (bb.maxX - bb.minX),
        45 + rnd() * 90,
        bb.minZ + rnd() * (bb.maxZ - bb.minZ),
      );
      return { g, phase: rnd() * 6.28, base: g.position.y, speed: 0.15 + rnd() * 0.2 };
    });
  }, [track]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    for (const b of items) {
      b.g.position.y = b.base + Math.sin(t * b.speed * 3 + b.phase) * 2.2;
      b.g.rotation.y = t * 0.05 + b.phase;
    }
  });

  return (
    <>
      {items.map((b, i) => (
        <primitive key={i} object={b.g} />
      ))}
    </>
  );
}

export function Boats({ track }: { track: Track }) {
  const items = useMemo(() => {
    const rnd = mulberry32(555);
    const sample = makeSample();
    const hullGeo = profile(
      [
        [-2.8, 0],
        [-2.8, 0.95],
        [1.8, 1.0],
        [3.2, 0.85],
        [2.3, 0],
      ],
      1.9,
      0.06,
    );
    const hullMat = new THREE.MeshStandardMaterial({
      color: PALETTE.hull,
      flatShading: true,
    });
    const mastGeo = new THREE.CylinderGeometry(0.07, 0.07, 7.6, 5);
    const mastMat = new THREE.MeshStandardMaterial({ color: "#b894d6", flatShading: true });
    const mainSail = triangles([0, 1.1, 0.2, 0, 7.6, 0.2, 0, 1.1, -2.7]);
    const jib = triangles([0, 1.1, 0.55, 0, 6.5, 0.55, 0, 1.1, 3.1]);
    const sub: number[] = [];
    for (let i = 0; i < track.count; i += 4) sub.push(i);

    const boats: { g: THREE.Group; phase: number }[] = [];
    for (let n = 0; n < 40 && boats.length < 18; n++) {
      const s = rnd() * track.length;
      track.sample(s, sample);
      const side = rnd() < 0.5 ? -1 : 1;
      const off = shoreWidth(s) + 30 + rnd() * 190;
      const p = sample.p.clone().addScaledVector(sample.r, side * off);
      // keep clear of any other stretch of land
      let ok = true;
      for (const i of sub) {
        const dx = p.x - track.pos[i * 3];
        const dz = p.z - track.pos[i * 3 + 2];
        if (dx * dx + dz * dz < (shoreWidth(i * track.step) + 22) ** 2) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const g = new THREE.Group();
      const hull = new THREE.Mesh(hullGeo, hullMat);
      const mast = new THREE.Mesh(mastGeo, mastMat);
      mast.position.set(0, 4.7, 0.25);
      const sailMat = new THREE.MeshStandardMaterial({
        color: PALETTE.sail[boats.length % PALETTE.sail.length],
        flatShading: true,
        side: THREE.DoubleSide,
        roughness: 0.9,
      });
      g.add(hull, mast, new THREE.Mesh(mainSail, sailMat), new THREE.Mesh(jib, sailMat));
      g.scale.setScalar(1.8 + rnd() * 1.6);
      g.position.set(p.x, SEA_Y - 0.1, p.z);
      g.rotation.y = rnd() * 6.28;
      boats.push({ g, phase: rnd() * 6.28 });
    }
    return boats;
  }, [track]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    for (const b of items) {
      b.g.rotation.z = Math.sin(t * 0.6 + b.phase) * 0.05;
      b.g.position.y = SEA_Y - 0.1 + Math.sin(t * 0.8 + b.phase) * 0.12;
    }
  });

  return (
    <>
      {items.map((b, i) => (
        <primitive key={i} object={b.g} />
      ))}
    </>
  );
}

// ------------------------------------------------------ start / finish line

function checkerTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const g = c.getContext("2d")!;
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 8; x++) {
      g.fillStyle = (x + y) % 2 ? "#ffffff" : "#5a2fb0";
      g.fillRect(x * 32, y * 32, 32, 32);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}

export function Gantry({ track }: { track: Track }) {
  const { pos, quat, checker } = useMemo(() => {
    const s = makeSample();
    track.sample(GANTRY_S, s);
    const q = new THREE.Quaternion().setFromRotationMatrix(roadBasis(s.r, s.t));
    return {
      pos: s.p.clone(),
      quat: q,
      checker: checkerTexture(),
    };
  }, [track]);

  return (
    <group position={pos} quaternion={quat}>
      {/* checkered line on the road */}
      <mesh position={[0, 0.07, 0]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[ROAD_HALF_WIDTH * 2, 2.4]} />
        <meshBasicMaterial map={checker} toneMapped={false} />
      </mesh>
    </group>
  );
}

// ------------------------------------------------------------- everything

/** Lane markings that only show on the main menu: an orange double line down the middle and
 *  dashed pink-white lane lines either side, like the poster. */
function MenuRoad({ track }: { track: Track }) {
  const parts = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 8;
    c.height = 64;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 8, 16); // a 4 m dash in every 16 m
    const dash = new THREE.CanvasTexture(c);
    dash.wrapT = THREE.RepeatWrapping;
    dash.repeat.set(1, 1 / 16);
    return {
      dash,
      centreA: buildRibbon(track, 0.07, 0.05, -0.2),
      centreB: buildRibbon(track, 0.07, 0.05, 0.2),
      laneL: buildRibbon(track, 0.1, 0.05, -4.2),
      laneR: buildRibbon(track, 0.1, 0.05, 4.2),
    };
  }, [track]);
  return (
    <group>
      {[parts.centreA, parts.centreB].map((m, i) => (
        <mesh key={i} geometry={m} renderOrder={3}>
          <meshBasicMaterial color={hdr("#ff7a2a", 1.8)} toneMapped={false} />
        </mesh>
      ))}
      {[parts.laneL, parts.laneR].map((m, i) => (
        <mesh key={i} geometry={m} renderOrder={3}>
          <meshBasicMaterial map={parts.dash} color={hdr("#ff9ad0", 1.4)} transparent toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

export function Scenery({ track, menu = false }: { track: Track; menu?: boolean }) {
  return (
    <>
      <Sky />
      <Sun />
      <Sea />
      <Terrain track={track} />
      <Road track={track} />
      <group visible={!menu}>
        <Chevrons track={track} />
        <Hills track={track} />
        <KitDressing track={track} gantryS={GANTRY_S} />
        <Landmarks track={track} avoid={GANTRY_S} />
      </group>
      <Roadside track={track} menu={menu} />
      <group visible={menu}>
        <MenuRoad track={track} />
      </group>
      <group visible={!menu}>
        <Balloons track={track} />
        <Boats track={track} />
        <Gantry track={track} />
        <Bridge track={track} />
        <Tunnel track={track} />
        <City track={track} />
      </group>
    </>
  );
}
