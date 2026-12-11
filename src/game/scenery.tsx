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

import { IS_MOBILE } from "./mobile";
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
    vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.2, h));
    col = mix(col, uMid2, smoothstep(0.1, 0.34, h));
    col = mix(col, uTop, smoothstep(0.24, 0.52, h));
    col += uGlow * pow(1.0 - h, 14.0) * 0.3;
    float sd = max(dot(d, uSun), 0.0);
    col += uGlow * (pow(sd, 6.0) * 0.12 + pow(sd, 28.0) * 0.6);
    // on the menu the sun burns: a wide red-orange halo hugging the disc
    col += uGlow * uMenu * (pow(sd, 26.0) * 0.45 + pow(sd, 130.0) * 1.0 + pow(sd, 600.0) * 1.8);
    // stars: a sparse hashed grid, only in the upper sky, fading in as it darkens
    // each star is a small soft dot inside its cell, not a whole hard-edged cell, so
    // stars do not crawl and flicker as the view turns
    vec3 q = d * 380.0;
    vec3 cell = floor(q);
    float n = hash3(cell);
    // on the menu there are more stars, right down to the horizon
    float star = step(mix(0.9966, 0.989, uMenu), n) * smoothstep(0.3, 0.1, length(fract(q) - 0.5)) * smoothstep(mix(0.22, 0.02, uMenu), mix(0.6, 0.3, uMenu), h);
    col += vec3(0.95, 0.88, 1.0) * star * (0.3 + 0.55 * fract(n * 91.7)) * uStars;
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
    u.uSun.value.set(liveSun[0], liveSun[1] - mood.t * 0.04, liveSun[2]).normalize();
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
    vec3 col = mix(uBottom, uTop, smoothstep(0.0, 0.5, y));
    // pushed past 1.0 so it blooms into a white-hot disc
    gl_FragColor = vec4(col * 2.6, 1.0);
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
          uSlat: { value: 0 }, // a plain disc: no slats cut into it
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
      .set(liveSun[0], liveSun[1] - mood.t * 0.04, liveSun[2])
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
      <meshStandardMaterial
        vertexColors
        flatShading
        roughness={1}
        onBeforeCompile={(shader) => {
          // land facing away from the sun (the far shore, seen from the road) went almost black
          // and read as a flat wall; a share of its own colour is added back, so it keeps its
          // shape and its colour at a distance
          shader.fragmentShader = shader.fragmentShader.replace(
            "#include <emissivemap_fragment>",
            "#include <emissivemap_fragment>\n totalEmissiveRadiance += vColor.rgb * 0.5;",
          );
        }}
        customProgramCacheKey={() => "terrain-lift-v1"}
      />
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

const CURB = 0.5; // height of the kerb blocks the neon tube runs along

export function Road({ track, menu = false }: { track: Track; menu?: boolean }) {
  const g = useMemo(() => {
    const tube = ROAD_HALF_WIDTH + CURB_W * 0.4; // the tube runs along the top of the kerb blocks
    return {
      road: buildRibbon(track, ROAD_HALF_WIDTH, 0.02),
      verge: buildRibbon(track, WALL_AT + 0.9, -0.03),
      tarmac: roadTexture(),
      // thin glowing tube: a hot core inside a slim coloured band
      // a thick orange tube with a hot yellow core, and a broad purple glow on the wall beside it
      bandL: buildRibbon(track, 0.22, CURB + 0.005, -tube),
      bandR: buildRibbon(track, 0.22, CURB + 0.005, tube),
      coreL: buildRibbon(track, 0.09, CURB + 0.01, -tube),
      coreR: buildRibbon(track, 0.09, CURB + 0.01, tube),
      // a slim violet border just outside the tube
      wallL: buildRibbon(track, 0.26, CURB + 0.003, -(tube + 0.5)),
      wallR: buildRibbon(track, 0.26, CURB + 0.003, tube + 0.5),
    };
  }, [track]);

  return (
    <group>
      <mesh geometry={g.verge}>
        <meshBasicMaterial color={PALETTE.verge} fog={false} polygonOffset polygonOffsetFactor={4} polygonOffsetUnits={4} />
      </mesh>
      <mesh geometry={g.road}>
        <meshBasicMaterial map={g.tarmac} color="#d4ccd2" fog={false} />
      </mesh>
      {/* the glowing tube along the kerb is for the race; on the menu it would only show as a stray
          white line across the far side of the road */}
      {!menu && [g.bandL, g.bandR].map((m, i) => (
        <mesh key={i} geometry={m} renderOrder={3}>
          <meshBasicMaterial color={hdr("#ff7a1c", 3.0)} toneMapped={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
        </mesh>
      ))}
      {!menu && [g.wallL, g.wallR].map((m, i) => (
        <mesh key={i} geometry={m} renderOrder={2}>
          <meshBasicMaterial color={hdr("#9a52f2", 1.15)} toneMapped={false} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
        </mesh>
      ))}
      {!menu && [g.coreL, g.coreR].map((m, i) => (
        <mesh key={i} geometry={m} renderOrder={4}>
          <meshBasicMaterial color={hdr("#ffe9a6", 4.8)} toneMapped={false} polygonOffset polygonOffsetFactor={-3} polygonOffsetUnits={-3} />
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
  const N = 4;
  const v: number[] = [];
  const row = (t: number) => {
    const x = len * t;
    const y = 1.15 * len * 0.22 * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5) - droop * t * t * len * 0.45;
    const w = halfWidth * Math.pow(Math.sin(Math.PI * (0.12 + 0.88 * t * 0.97)), 0.7) * (t > 0.97 ? 0 : 1);
    const lift = 0.32 * w; // the keel stands proud of the edges, so each leaf is folded and chunky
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

/** The main menu is a loop: the car stays at this point on the first straight, and the world
 *  moves past it. The trees are laid out in a pattern that repeats every MENU_PERIOD metres and
 *  slid back at the car's speed, so when one period has gone by the picture is exactly where it
 *  started, with no jump. */
export const MENU_S = 150;
export const MENU_SPEED = 29; // m/s, the menu car's cruising speed
const MENU_PERIOD = 256; // metres; a multiple of the 16 m lane dash, so the dashes line up too

/** A gentle wind in the vertex shader, shared by the palms and the grass. The sway is worked
 *  out in world space (so every tuft and tree leans the same way, whichever way it was turned)
 *  and brought back into the instance's own space. Amount grows with height above the root,
 *  and a slow wave travels across the ground so it reads as gusts, not everything at once. */
function addWind(mat: THREE.Material, key: string, height: number, amount: number, flutter: number, fade?: [number, number], palm = false) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    shader.uniforms.uTime = windTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          float h = clamp(position.y / ${height.toFixed(2)}, 0.0, 1.0);
          float hh = h * h;
          vec2 at = instanceMatrix[3].xz;
          float gust = sin(uTime * 1.4 - dot(at, vec2(0.55, 0.35)) * 0.045) * 0.65
                     + sin(uTime * 2.4 - dot(at, vec2(0.3, 0.6)) * 0.08) * 0.35;
          vec3 w;
          ${
            palm
              ? `// A palm: the whole trunk leans and returns as one stiff bend, back and forth along the
          // wind (never round in a circle), a little more the higher up it is. Only the leaves
          // flutter, and they flutter up and down along the same line.
          vec2 wd = normalize(vec2(1.0, 0.4));
          float ph = at.x * 0.021 + at.y * 0.034;
          float sway = 0.35 + sin(uTime * 1.1 + ph) * 0.6 + sin(uTime * 1.9 + ph * 1.7) * 0.25;
          w = vec3(wd.x, 0.0, wd.y) * sway * ${amount.toFixed(3)} * hh;
          // how far this vertex is from the trunk's own axis: the trunk is 0, a leaf is 1
          float axisX = 1.5 * pow(clamp(position.y / 8.0, 0.0, 1.2), 2.0);
          float leaf = smoothstep(0.4, 1.1, length(vec2(position.x - axisX, position.z)));
          float flap = sin(uTime * 2.4 + position.x * 1.7 + position.z * 1.3 + ph * 3.0);
          w += vec3(wd.x, 0.0, wd.y) * flap * ${flutter.toFixed(3)} * leaf * 0.7;
          w.y += flap * ${flutter.toFixed(3)} * leaf * 0.9;`
              : `w = vec3(gust * ${amount.toFixed(3)} * hh + 0.4 * ${amount.toFixed(3)} * hh,
                        0.0,
                        cos(uTime * 0.7 + at.x * 0.03) * 0.35 * ${amount.toFixed(3)} * hh);
          // little leaf flutter, from each vertex's own position
          w.x += sin(uTime * 2.6 + position.x * 3.1 + position.z * 2.3 + at.x * 0.7) * ${flutter.toFixed(3)} * h;
          w.z += cos(uTime * 2.2 + position.z * 2.7 + position.x * 1.9 + at.y * 0.7) * ${flutter.toFixed(3)} * h;`
          }
          float sc = length(instanceMatrix[0].xyz);
          transformed += (transpose(mat3(instanceMatrix)) * w) / (sc * sc);
          ${
            fade
              ? `// shrink away with distance, so the far edge of the grass is a soft taper and not a line
          vec2 wp = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
          transformed *= 1.0 - smoothstep(${fade[0].toFixed(1)}, ${fade[1].toFixed(1)}, length(wp - cameraPosition.xz));`
              : ""
          }
        }`,
      );
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

/** Surfaces that face the sun light up warm, the rest stay in the dark plum shade: the leaves
 *  then read as lit from the sunset, with a bright side and a dark side to every frond. */
function addSunFacing(mat: THREE.Material, key: string, color: string, strength: number) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    shader.uniforms.uSunLit = { value: new THREE.Color(color) };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uSunLit;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        #if NUM_DIR_LIGHTS > 0
        {
          float facing = max(dot(normalize(normal), directionalLights[0].direction), 0.0);
          totalEmissiveRadiance += uSunLit * pow(facing, 1.4) * ${strength.toFixed(2)};
        }
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

/** Colours a leaf with a range of shades instead of one flat tone: darker toward the root and
 *  the edges, lighter and warmer toward the tip and along the middle rib, with a little random
 *  variation from one facet to the next. Kept dark, so the sun-side lighting still stands out. */
function shadeLeaf(g: THREE.BufferGeometry, len: number, half: number, hex: string, rnd: () => number) {
  const pos = g.attributes.position;
  const base = new THREE.Color(hex);
  const warm = new THREE.Color("#8a4426");
  const deep = new THREE.Color("#1e0f26");
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  // one random shade per triangle, so neighbouring facets differ a little
  for (let i = 0; i < pos.count; i += 3) {
    const jit = 0.82 + rnd() * 0.34;
    for (let k = 0; k < 3; k++) {
      const t = Math.min(1, Math.max(0, pos.getX(i + k) / len));
      const edge = Math.min(1, Math.abs(pos.getZ(i + k)) / half);
      c.copy(deep).lerp(base, 0.35 + 0.65 * t); // root is deep, the body is the leaf's own tone
      c.lerp(warm, Math.pow(t, 1.5) * (1 - edge) * 0.45); // tips and the rib pick up warm
      c.multiplyScalar(jit * (1 - 0.25 * edge));
      col.set([c.r, c.g, c.b], (i + k) * 3);
    }
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

function palmGeometry() {
  const rnd = mulberry32(7);
  // a tall, slim trunk that bows to one side, with a small knot where the leaves meet
  const H = 8;
  const BOW = 1.5;
  const trunk = new THREE.CylinderGeometry(0.16, 0.32, H, 6, 8);
  trunk.translate(0, H / 2, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / H;
    pos.setX(i, pos.getX(i) + t * t * BOW);
  }
  const parts: THREE.BufferGeometry[] = [prep(trunk, "#b03a5e")]; // a warm, dark pink-red trunk
  const top = [BOW, H - 0.05, 0];
  const knot = new THREE.IcosahedronGeometry(0.75, 0);
  knot.scale(1, 0.8, 1);
  knot.translate(top[0], top[1] + 0.1, 0);
  parts.push(prep(knot, "#3a1426"));
  // a full crown of long, narrow leaves, nearly black in the shade and red-brown where the
  // sun catches them; most arch out and hang, a few stand up in the middle
  const tones = ["#7a3028", "#3a2036", "#682428", "#46263e", "#32182c", "#5c2a1e", "#4a1e30", "#6e3a26"];
  // three layers of fronds, so the crown is full of branches: a tuft standing up in the
  // middle, a ring that arches out, and an outer ring that droops
  const layers = [
    { n: 5, len: 2.3, w: 1.2, droop: 0.9, tilt: 1.0, tiltVar: 0.25 }, // upright, in the middle
    { n: 7, len: 3.0, w: 1.5, droop: 1.5, tilt: 0.5, tiltVar: 0.2 }, // arching
    { n: 8, len: 3.2, w: 1.35, droop: 2.5, tilt: 0.12, tiltVar: 0.2 }, // drooping
  ];
  let idx = 0;
  for (const L of layers) {
    for (let i = 0; i < L.n; i++) {
      const len = L.len * (0.88 + rnd() * 0.25);
      const wid = L.w * (0.85 + rnd() * 0.3);
      const f = palmLeaf(len, wid, L.droop * (0.85 + rnd() * 0.3));
      shadeLeaf(f, len, wid, tones[idx % tones.length], rnd); // shaded before it is bent into place
      f.rotateZ(L.tilt + (rnd() - 0.5) * L.tiltVar);
      f.rotateY((i / L.n) * Math.PI * 2 + rnd() * 0.5 + idx * 0.37);
      f.translate(top[0], top[1], 0);
      idx++;
      parts.push(f);
    }
  }
  return mergeGeometries(parts, false)!;
}

/** A tuft of low-poly grass: a handful of three-sided blades leaning out from one spot,
 *  dark at the root and lighter at the tip. */
function grassGeometry() {
  const rnd = mulberry32(31);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 10; i++) {
    const h = 0.3 + rnd() * 0.22;
    const blade = new THREE.ConeGeometry(0.065 + rnd() * 0.03, h, 3, 1, true);
    blade.translate(0, h / 2, 0);
    blade.rotateZ((rnd() - 0.5) * 0.45);
    blade.rotateX((rnd() - 0.5) * 0.45);
    blade.rotateY(rnd() * 6.28);
    blade.translate((rnd() - 0.5) * 0.8, 0, (rnd() - 0.5) * 0.8);
    // darker at the base, lighter toward the tip
    const pos = blade.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const lo = new THREE.Color("#2a1448");
    const hi = new THREE.Color("#8a4cb0");
    const c = new THREE.Color();
    for (let k = 0; k < pos.count; k++) {
      c.copy(lo).lerp(hi, Math.min(1, Math.max(0, pos.getY(k) / 0.5)));
      col.set([c.r, c.g, c.b], k * 3);
    }
    blade.setAttribute("color", new THREE.BufferAttribute(col, 3));
    parts.push(blade.toNonIndexed());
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

/** Shared clock for the wind sway. */
const windTime = { value: 0 };

export function Roadside({ track, menu = false }: { track: Track; menu?: boolean }) {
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
          const sc = 0.9 + rnd() * 0.5;
          const tall = 0.78 + rnd() * 0.6;
          const wide = 0.82 + rnd() * 0.42;
          palms.push(composeLean(p.x, p.y - GROUND_DROP, p.z, rnd() * 6.28, (rnd() - 0.3) * 0.2, sc * wide, sc * tall));
          palmCols.push(new THREE.Color(0.8 + rnd() * 0.25, 0.72 + rnd() * 0.3, 0.7 + rnd() * 0.25));
        }
      }
    }

    // low-poly grass tufts across the dry land beside the road, so the stretches with no
    // buildings do not read as bare ground
    {
      const grng = mulberry32(4242);
      const tufts: THREE.Matrix4[] = [];
      const tuftCols: THREE.Color[] = [];
      for (let s = 8; s < track.length - 8; s += 0.95 + grng() * 0.4) {
        if (near(s) || track.bridgeAt(s) > 0.02 || track.tunnelAt(s) > 0.02 || track.cityAt(s) > 0.02) continue;
        const D = shoreWidth(s);
        if (D < WALL_AT + 6) continue;
        track.sample(s, sample);
        for (const side of [-1, 1]) {
          const n = IS_MOBILE ? 6 : 18;
          for (let k = 0; k < n; k++) {
            const off = WALL_AT + 2 + grng() * Math.max(0.5, D - WALL_AT - 5);
            const p = sample.p.clone().addScaledVector(sample.r, side * off);
            const sc = 0.8 + grng() * 0.7;
            tufts.push(compose(p.x, p.y - GROUND_DROP, p.z, grng() * 6.28, sc));
            const j = 0.75 + grng() * 0.5;
            tuftCols.push(new THREE.Color(j, j * (0.9 + grng() * 0.2), j));
          }
        }
      }
      // small cells, so the far ones can be switched off: the grass is only worth drawing
      // within a few hundred metres, and there is a lot of it
      const grassMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, side: THREE.DoubleSide });
      addWind(grassMat, "grass-wind-v3", 0.5, 0.4, 0.09, IS_MOBILE ? [90, 190] : [170, 340]); // grass bends and ripples in the wind
      const grass = chunkedInstances(
        grassGeometry(),
        grassMat,
        tufts,
        tuftCols,
        90,
      );
      grp.add(grass);
      grp.userData.grass = grass;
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

    // The earlier palm: a thick leaning trunk with a crown of broad, folded leaves in
    // alternating red-brown and plum, flat shaded so the sun and the sky light shape it.
    const keep: THREE.Object3D[] = [];
    const palmMat = addRim(
      new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, side: THREE.DoubleSide }),
      "#ff6a38",
      0.2,
      3.5,
    );
    addWind(palmMat, "palm-wind-v5", 8.6, 0.7, 0.3, undefined, true); // the crowns sway very gently
    addSunFacing(palmMat, "palm-wind-sun-v1", "#ff7a3a", 0.55); // the sun-side of every leaf glows warm
    const palmMesh = instanced(palmGeometry(), palmMat, palms, palmCols);
    grp.add(palmMesh);

    // the menu's own trees: one stretch of road's worth, repeated, so the scene can loop
    {
      const mrnd = mulberry32(555);
      track.sample(MENU_S, sample);
      const p0 = sample.p.clone();
      const t0 = sample.t.clone();
      const r0 = sample.r.clone();
      const reach = Math.max(0.5, shoreWidth(MENU_S) - WALL_AT - 4.5);
      const base: { z: number; side: number; off: number; sc: number; tall: number; wide: number; yaw: number; lean: number; col: THREE.Color }[] = [];
      for (let z = 3; z < MENU_PERIOD; z += 9 + mrnd() * 12) {
        for (const side of [-1, 1]) {
          if (mrnd() > 0.8) continue;
          base.push({
            z: z + mrnd() * 4,
            side,
            off: WALL_AT + 1.3 + mrnd() * reach,
            sc: 0.9 + mrnd() * 0.5,
            tall: 0.78 + mrnd() * 0.6,
            wide: 0.82 + mrnd() * 0.42,
            yaw: mrnd() * 6.28,
            lean: (mrnd() - 0.3) * 0.2,
            col: new THREE.Color(0.8 + mrnd() * 0.25, 0.72 + mrnd() * 0.3, 0.7 + mrnd() * 0.25),
          });
        }
      }
      const menuMats: THREE.Matrix4[] = [];
      const menuCols: THREE.Color[] = [];
      for (let n = -1; n <= 2; n++) {
        for (const b of base) {
          const x = p0.x + r0.x * b.side * b.off + t0.x * (b.z + n * MENU_PERIOD);
          const y = p0.y - GROUND_DROP;
          const z = p0.z + r0.z * b.side * b.off + t0.z * (b.z + n * MENU_PERIOD);
          menuMats.push(composeLean(x, y, z, b.yaw, b.lean, b.sc * b.wide, b.sc * b.tall));
          menuCols.push(b.col);
        }
      }
      const menuGrp = instanced(palmGeometry(), palmMat, menuMats, menuCols);
      grp.add(menuGrp);
      grp.userData.menuPalms = menuGrp;
      grp.userData.menuDir = t0;
      keep.push(menuGrp); // the main menu shows these trees, and nothing else built
    }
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
  }, [track]);

  const loopU = useRef(0);
  useFrame(({ clock, camera }, dt) => {
    windTime.value = clock.elapsedTime;
    // the menu loop: the trees slide back past the car at its speed, and wrap round every period
    const mg = group.userData.menuPalms as THREE.Object3D | undefined;
    if (mg && menu) {
      loopU.current = (loopU.current + Math.min(dt, 1 / 20) * MENU_SPEED) % MENU_PERIOD;
      mg.position.copy(group.userData.menuDir as THREE.Vector3).multiplyScalar(-loopU.current);
    }
    // draw distance for the grass: only the cells near the camera are drawn
    const grass = group.userData.grass as THREE.Group | undefined;
    if (grass) {
      const cp = camera.position;
      for (const ch of grass.children) {
        const bs = (ch as THREE.InstancedMesh).boundingSphere;
        if (!bs) continue;
        const dx = bs.center.x - cp.x;
        const dz = bs.center.z - cp.z;
        const r = (IS_MOBILE ? 200 : 350) + bs.radius;
        ch.visible = dx * dx + dz * dz < r * r;
      }
    }
  });

  // on the main menu only the palms stay: no huts, towers or buildings
  useEffect(() => {
    group.children.forEach((ch) => {
      // on the menu only its own trees show; in the race those trees are hidden and the lap's own are shown
      ch.visible = menu ? (group.userData.keep as THREE.Object3D[]).includes(ch) : ch !== group.userData.menuPalms;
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

// ---------------------------------------------------------------- birds

/** A few small flocks of birds, very far off and high in the sky, drifting slowly across it.
 *  Each bird is two flat triangles for wings that flap, in a dark low-poly silhouette. Their
 *  positions are worked out from the camera every frame, so they stay as far away as the
 *  mountains no matter how far the car drives. */
export function Birds() {
  const flocks = useMemo(() => {
    const rnd = mulberry32(808);
    const wing = new THREE.BufferGeometry();
    // a wing out along +x, a slim triangle that is wider at the shoulder
    wing.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0.32, 0, 0, -0.32, 1.1, 0, -0.1], 3));
    wing.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({ color: "#3a1a40", side: THREE.DoubleSide, fog: false, toneMapped: false });
    const out: {
      g: THREE.Group;
      az: number;
      el: number;
      speed: number;
      dist: number;
      wings: { l: THREE.Mesh; r: THREE.Mesh; ph: number }[];
    }[] = [];
    const FL = 4;
    for (let f = 0; f < FL; f++) {
      const g = new THREE.Group();
      const n = 4 + Math.floor(rnd() * 4);
      const wings: { l: THREE.Mesh; r: THREE.Mesh; ph: number }[] = [];
      for (let i = 0; i < n; i++) {
        const b = new THREE.Group();
        const l = new THREE.Mesh(wing, mat);
        const r = new THREE.Mesh(wing, mat);
        r.scale.x = -1;
        b.add(l, r);
        // a loose V behind the leader
        const row = Math.ceil(i / 2);
        const side = i % 2 === 0 ? 1 : -1;
        b.position.set(side * row * 34, (rnd() - 0.5) * 8, row * 24);
        b.scale.setScalar(15 + rnd() * 6);
        g.add(b);
        wings.push({ l, r, ph: rnd() * 6.28 });
      }
      out.push({
        g,
        az: (f / FL) * Math.PI * 2 + rnd() * 0.5,
        el: 0.1 + rnd() * 0.2,
        speed: (rnd() < 0.5 ? -1 : 1) * (0.006 + rnd() * 0.008),
        dist: 1500 + rnd() * 500,
        wings,
      });
    }
    return out;
  }, []);

  useFrame(({ clock, camera }) => {
    const t = clock.elapsedTime;
    for (const f of flocks) {
      const az = f.az + t * f.speed;
      const ce = Math.cos(f.el);
      f.g.position.set(
        camera.position.x + Math.sin(az) * ce * f.dist,
        camera.position.y + Math.sin(f.el) * f.dist + Math.sin(t * 0.3 + f.az) * 6,
        camera.position.z + Math.cos(az) * ce * f.dist,
      );
      // fly along the direction of drift, wings across it
      f.g.rotation.y = az + (f.speed > 0 ? Math.PI : 0);
      for (const w of f.wings) {
        const flap = Math.sin(t * 5.5 + w.ph) * 0.55;
        w.l.rotation.z = flap;
        w.r.rotation.z = -flap;
      }
    }
  });

  return (
    <>
      {flocks.map((f, i) => (
        <primitive key={i} object={f.g} />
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
  // the lane dashes slide past at the car's speed, so the road is part of the loop too
  useFrame((_, dt) => {
    parts.dash.offset.y = (parts.dash.offset.y + (Math.min(dt, 1 / 20) * MENU_SPEED) / 16) % 1;
  });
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
      <Road track={track} menu={menu} />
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
        <Birds />
        <Boats track={track} />
        <Gantry track={track} />
        <Bridge track={track} />
        <Tunnel track={track} />
        <City track={track} />
      </group>
    </>
  );
}
