"use client";

import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { SUN_DIR } from "./palette";
import { carFx } from "./carFx";
import { addRim } from "./rim";

// The car is a widebody '65 fastback coupe (public/models/hoon.glb), optimised
// in Blender from the supplied rigged model: every sponsor decal and logo
// removed, the hidden underbody dropped, and the rest decimated from 278k to
// 70k faces. It is exported at real size (4.7 m long) with the nose on +z, so
// Object3D.lookAt drives it down the road, and with a pivot at the centre of
// each wheel so the wheels can spin and the front pair can steer.

export const WHEEL_RADIUS = 0.342;

/** Moves the triangles of the glass mesh that sit at the very back of the car, the
 *  tail-light lenses, into their own mesh that uses the tail light material. */
function splitTailLenses(root: THREE.Object3D, mesh: THREE.Mesh, tailMat: THREE.Material) {
  const g = mesh.geometry;
  const pos = g.getAttribute("position");
  const idx = g.index;
  const tris = idx ? idx.count / 3 : pos.count / 3;
  const v = new THREE.Vector3();
  const lens: number[] = [];
  const rest: number[] = [];
  for (let t = 0; t < tris; t++) {
    const i = [0, 1, 2].map((k) => (idx ? idx.getX(t * 3 + k) : t * 3 + k));
    v.set(0, 0, 0);
    for (const j of i) v.add(new THREE.Vector3().fromBufferAttribute(pos, j));
    v.multiplyScalar(1 / 3);
    mesh.localToWorld(v);
    root.worldToLocal(v);
    // the rear of the car is -z, and the lenses sit on the rear face at about -2.3
    if (v.z > 1.8) continue; // the headlight dome glass is left out, so the lamp and its taped X show as in the original
    (v.z < -2.2 ? lens : rest).push(...i);
  }
  if (!lens.length) return;
  const lensGeo = g.clone();
  lensGeo.setIndex(lens);
  const glassGeo = g.clone();
  glassGeo.setIndex(rest);
  mesh.geometry = glassGeo;
  mesh.add(new THREE.Mesh(lensGeo, tailMat));
}

const hdr = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** A tiny sunset studio baked into an environment map, so the paint and
 *  glass pick up pink and orange streaks instead of looking matte. */
function useEnvMap() {
  const gl = useThree((s) => s.gl);
  return useMemo(() => {
    const scene = new THREE.Scene();
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(50, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
        fragmentShader: `varying vec3 vD; void main(){
          float h = vD.y;
          vec3 low = vec3(0.04, 0.01, 0.09);
          vec3 hor = vec3(1.1, 0.32, 0.62);
          vec3 mid = vec3(0.34, 0.12, 0.66);
          vec3 top = vec3(0.10, 0.04, 0.30);
          vec3 c = mix(low, hor, smoothstep(-0.25, 0.02, h));
          c = mix(c, mid, smoothstep(0.02, 0.4, h));
          c = mix(c, top, smoothstep(0.35, 1.0, h));
          gl_FragColor = vec4(c, 1.0);
        }`,
      }),
    );
    scene.add(sky);
    const panel = (color: THREE.Color, w: number, h: number, pos: [number, number, number]) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false }),
      );
      m.position.set(...pos);
      m.lookAt(0, 0, 0);
      scene.add(m);
    };
    const sun = SUN_DIR.map((v) => v * 40) as [number, number, number];
    panel(hdr("#ffb070", 7), 16, 16, sun);
    panel(hdr("#ff4fb0", 5), 30, 3, [0, 14, 30]);
    panel(hdr("#ff4fb0", 4), 30, 3, [-32, 10, -4]);
    panel(hdr("#ffb347", 4), 30, 3, [32, 10, -4]);
    const pm = new THREE.PMREMGenerator(gl);
    const rt = pm.fromScene(scene, 0.02);
    pm.dispose();
    return rt.texture;
  }, [gl]);
}
/** A soft round glow, for the brake lights. */
function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.45)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// bump the version whenever the file is re-exported, so no browser can reuse an old copy
const CAR_URL = "/models/hoon.glb?v=4";
useGLTF.preload(CAR_URL);

/** Dark tinted glass that mostly reflects: the sunset studio shows up as bright
 *  streaks across it, the edges pick up a pink rim, and it is fully opaque, so you
 *  never see the inside of the car. Used for the windscreen, the rear window and the
 *  door windows alike. */
function tintedGlass(env: THREE.Texture, depthWrite = false) {
  const glass = new THREE.MeshPhysicalMaterial({
    name: "Glass",
    color: "#171048", // a deep indigo tint
    metalness: 0.15,
    roughness: 0.03,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    reflectivity: 1,
    envMap: env,
    envMapIntensity: 1.6,
    transparent: false,
    opacity: 1,
    // the model's own glass faces point into the cabin, so draw both sides
    side: THREE.DoubleSide,
    depthWrite,
  });
  return addRim(glass, "#ff7ad9", 0.9, 2.4);
}

/** A door window shaped like a real one: it fills the opening between the A pillar
 *  and the C pillar, with the top corners rounded the way a coupe's are, and its
 *  shading curves across it (the normals bend outward) so a reflection sweeps over it
 *  instead of sitting on it as one flat slab. side is -1 or +1. */
function doorPane(side: number) {
  const yb = 0.78; // the base of the window: it sits down on the door's beltline, with no gap
  const yt = 1.17; // the roofline
  const x = (y: number) => side * (0.74 - (y - yb) * 0.38 - 0.012);
  const Abot = new THREE.Vector3(x(yb), yb, 0.58);
  const Atop = new THREE.Vector3(x(yt), yt, 0.17);
  const Ctop = new THREE.Vector3(x(yt), yt, -1.12);
  const Cbot = new THREE.Vector3(x(yb), yb, -1.42);

  // the outline in unit coordinates (u front to back, v bottom to top)
  const sh = new THREE.Shape();
  const bl = [0.03, 0.07];
  const br = [0.06, 0.09];
  const tr = [0.17, 0.3];
  const tl = [0.1, 0.28];
  sh.moveTo(bl[0], 0);
  sh.lineTo(1 - br[0], 0);
  sh.quadraticCurveTo(1, 0, 1, br[1]);
  sh.lineTo(1, 1 - tr[1]);
  sh.quadraticCurveTo(1, 1, 1 - tr[0], 1);
  sh.lineTo(tl[0], 1);
  sh.quadraticCurveTo(0, 1, 0, 1 - tl[1]);
  sh.lineTo(0, bl[1]);
  sh.quadraticCurveTo(0, 0, bl[0], 0);

  const g = new THREE.ShapeGeometry(sh, 10);
  const pos = g.getAttribute("position");
  const n = new Float32Array(pos.count * 3);
  const B = new THREE.Vector3();
  const T = new THREE.Vector3();
  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i);
    const v = pos.getY(i);
    B.lerpVectors(Abot, Cbot, u);
    T.lerpVectors(Atop, Ctop, u);
    P.lerpVectors(B, T, v);
    pos.setXYZ(i, P.x, P.y, P.z);
    // bulge outward: the pane faces out most in the middle and rolls away at its edges
    N.set(side * 1.0, (v - 0.5) * 0.7, (u - 0.5) * 0.9).normalize();
    n.set([N.x, N.y, N.z], i * 3);
  }
  g.setAttribute("normal", new THREE.BufferAttribute(n, 3));
  return g;
}

/** A soft tint for the door glass: darker at the base, a deep indigo above, and a
 *  faint diagonal sheen. */
function doorGlassTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const g = c.getContext("2d")!;
  const v = g.createLinearGradient(0, 128, 0, 0);
  v.addColorStop(0, "#0a0724");
  v.addColorStop(0.55, "#161046");
  v.addColorStop(1, "#2a1d78");
  g.fillStyle = v;
  g.fillRect(0, 0, 128, 128);
  const d = g.createLinearGradient(0, 128, 128, 0);
  d.addColorStop(0.25, "rgba(255,255,255,0)");
  d.addColorStop(0.45, "rgba(190,170,255,0.22)");
  d.addColorStop(0.62, "rgba(255,255,255,0)");
  g.fillStyle = d;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Restyle the model's own materials for the game's dusk, by name. */
/** The headlights wear the original car's X of black tape. The lamp mesh has no such marking, so it is
 *  drawn onto the lens from the position on the lamp: two crossed bars and a few short edge ticks. */
function headlamp(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLamp;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLamp = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLamp;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float tape = 0.0;
        if (vLamp.z > 1.8) {
          vec2 q = vec2(abs(vLamp.x) - 0.71, vLamp.y - 0.609);
          float r = length(q);
          float bars = 1.0 - smoothstep(0.0052, 0.0075, abs(abs(q.x) - abs(q.y)) * 0.7071);
          float ticks = (1.0 - smoothstep(0.004, 0.0055, abs(q.x))) * step(0.071, abs(q.y))
                      + (1.0 - smoothstep(0.004, 0.0055, abs(q.y))) * step(0.071, abs(q.x));
          tape = clamp(bars * (1.0 - smoothstep(0.072, 0.077, r)) + ticks * (1.0 - smoothstep(0.082, 0.086, r)), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), tape);
          totalEmissiveRadiance *= 1.0 - tape;
        }`,
      );
  };
  mat.customProgramCacheKey = () => "headlamp-x";
  return mat;
}

function restyle(src: THREE.Material, env: THREE.Texture): THREE.Material {
  const m = src as THREE.MeshStandardMaterial;
  const n = m.name;
  const std = (p: THREE.MeshStandardMaterialParameters) =>
    new THREE.MeshStandardMaterial({ envMap: env, ...p });

  if (n.startsWith("Body_Paint")) {
    // The car's own paint: black, with its dark grey zig-zag camouflage, in a satin finish
    return addRim(
      new THREE.MeshPhysicalMaterial({
        map: m.map,
        color: hdr("#ffffff", 1.5), // the printed camo is very dark, so it is lifted a little to stay readable
        metalness: 0.15,
        roughness: 0.42,
        clearcoat: 0.3,
        clearcoatRoughness: 0.35,
        envMap: env,
        envMapIntensity: 0.28, // a low reflection, so the sunset does not wash the black paint violet
      }),
      "#ff5fcb",
      0.07,
      3.2,
    );
  }
  if (/^(Sticker_|Window_Sticker|Bolts)/.test(n) && m.map) {
    // the sponsor decals: Monster, Ford, Forza Horizon, Hoonigan, the numbers and the rest. They sit
    // a hair above the paint, so they are pulled forward a little in depth, and lifted slightly so
    // they stay readable in the dusk light
    return new THREE.MeshStandardMaterial({
      map: m.map,
      emissiveMap: m.map,
      emissive: new THREE.Color("#ffffff"),
      emissiveIntensity: 0.32,
      roughness: 0.45,
      metalness: 0,
      transparent: m.transparent,
      alphaTest: m.alphaTest,
      depthWrite: !m.transparent,
      side: THREE.FrontSide, // one-sided, so the far side of a decal is never seen through the glass
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      envMap: env,
      envMapIntensity: 0.3,
    });
  }
  if (n.startsWith("Glass")) return tintedGlass(env);
  if (n.startsWith("Tail_Lights")) {
    // tail lights and the red-hot brake discs
    return std({ color: "#ff2a18", emissive: new THREE.Color("#ff2a18"), emissiveIntensity: 2.8, metalness: 0.3, roughness: 0.4 });
  }
  if (n === "Lights") return headlamp(std({ color: "#ffffff", emissive: new THREE.Color("#fff4e0"), emissiveIntensity: 0.9, metalness: 0.2, roughness: 0.3 }));
  if (n.startsWith("Light_2")) {
    return std({ color: "#ffffff", emissive: new THREE.Color("#fff4e0"), emissiveIntensity: 0.45, metalness: 0.2, roughness: 0.3 });
  }
  if (n.startsWith("Caliper")) {
    return std({ color: "#ff2d7a", emissive: new THREE.Color("#ff2d7a"), emissiveIntensity: 2.4, metalness: 0.4, roughness: 0.4 });
  }
  if (n === "material") {
    // the wheel faces
    return addRim(
      std({ color: "#5a4a8c", metalness: 0.5, roughness: 0.6, envMapIntensity: 0.3 }),
      "#ff7ad9",
      0.22,
      3,
    );
  }
  if (n.startsWith("Glossy_Black") || n.startsWith("Black_Plastic") || n.startsWith("Leather")) {
    return addRim(std({ color: "#050209", metalness: 0.2, roughness: 0.62, envMapIntensity: 0.4 }), "#ff5fcb", 0.45, 3.4);
  }
  if (n.startsWith("Tire")) return std({ color: "#050308", roughness: 0.85 });
  // metal, carbon fibre and the rest keep their own maps, picking up the reflections
  m.envMap = env;
  m.envMapIntensity = 1.0;
  return m;
}

/** Each wheel is a pivot node with its tyre, rim and brake parts as children, and
 *  the parts should sit centred on that pivot. If a model ever arrives with the
 *  parts offset (a bad export, or a stale cached copy), the wheel would swing
 *  around the car as it spins, so check every wheel and re-centre it if needed. */
function centreWheels(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  root.traverse((node) => {
    if (!/^Wheel_/.test(node.name) || !node.children.length) return;
    const box = new THREE.Box3().setFromObject(node);
    const pivot = node.getWorldPosition(new THREE.Vector3());
    const off = box.getCenter(new THREE.Vector3()).sub(pivot);
    if (off.length() > 0.08) node.children.forEach((child) => child.position.sub(off));
  });
  root.updateMatrixWorld(true);
}

export function Car() {
  const gltf = useGLTF(CAR_URL);
  const env = useEnvMap();

  const { root, wheels, tail } = useMemo(() => {
    const root = gltf.scene.clone(true);
    centreWheels(root);
    const cache = new Map<THREE.Material, THREE.Material>();
    const wheels: { node: THREE.Object3D; front: boolean }[] = [];
    root.updateMatrixWorld(true);
    // deep, matte red so the sunset lights cannot tint it orange or pink; the glow is pure red
    const tail = new THREE.MeshStandardMaterial({
      color: "#4a0503",
      emissive: new THREE.Color("#ff0000"),
      emissiveIntensity: 1.1,
      metalness: 0,
      roughness: 0.55,
    });
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && o.name === "Body_Tail_Lights") {
        mesh.material = tail; // the rear light bar only; the red-hot brake discs keep the shared material
      } else if (mesh.isMesh) {
        const conv = (m: THREE.Material) => {
          if (!cache.has(m)) cache.set(m, restyle(m, env));
          return cache.get(m)!;
        };
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(conv) : conv(mesh.material);
      }
      if (/^Wheel_/.test(o.name)) {
        o.rotation.order = "YXZ";
        wheels.push({ node: o, front: o.name.startsWith("Wheel_F") });
      }
    });
    // the row of small LED dots around the windscreen is its own mesh: leave it out
    const dots = root.getObjectByName("Body_Light_2") as THREE.Mesh | undefined;
    if (dots?.isMesh) {
      // this mesh holds the windscreen LED dots (hidden) and the X of tape across each headlight (kept, black)
      const g = dots.geometry;
      const pos = g.getAttribute("position");
      const idx = g.index;
      const keep: number[] = [];
      const c = new THREE.Vector3();
      const n = idx ? idx.count / 3 : pos.count / 3;
      for (let t = 0; t < n; t++) {
        const i = [0, 1, 2].map((k) => (idx ? idx.getX(t * 3 + k) : t * 3 + k));
        c.set(0, 0, 0);
        for (const j of i) c.add(new THREE.Vector3().fromBufferAttribute(pos, j));
        c.multiplyScalar(1 / 3);
        if (c.z > 1.8) keep.push(...i);
      }
      dots.visible = false;
      if (keep.length) {
        const xg = g.clone();
        xg.setIndex(keep);
        const tapeX = new THREE.Mesh(xg, new THREE.MeshStandardMaterial({ color: "#060606", roughness: 0.7, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
        dots.parent?.add(tapeX);
      }
    }
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && /Glass/.test((mesh.material as THREE.Material).name ?? "")) mesh.renderOrder = 3;
    });
    // The tail-light lenses are part of the model's glass mesh. Split them out, so the
    // windows stay tinted glass and the lenses take the red tail light material.
    root.updateMatrixWorld(true);
    const glass = root.getObjectByName("Body_Glass") as THREE.Mesh | undefined;
    if (glass?.isMesh) splitTailLenses(root, glass, tail);
    return { root, wheels, tail };
  }, [gltf, env]);

  const doorL = useMemo(() => doorPane(-1), []);
  const doorR = useMemo(() => doorPane(1), []);
  const sideGlass = useMemo(() => {
    const m = tintedGlass(env, true) as THREE.MeshPhysicalMaterial;
    m.map = doorGlassTexture();
    m.color.set("#ffffff");
    m.envMapIntensity = 0.9; // a calmer reflection than the windscreen, so it does not read as a mirror
    return m;
  }, [env]);
  const glowTex = useMemo(glowTexture, []);
  const angle = useRef(0);
  const brake = useRef(0);
  const glowRef = useRef<THREE.MeshBasicMaterial>(null);
  const spillRef = useRef<THREE.MeshBasicMaterial>(null);

  useFrame((_, dt) => {
    // distance rolled, in metres, divided by the wheel radius gives the turn
    angle.current += (carFx.v * Math.min(dt, 1 / 30)) / WHEEL_RADIUS;
    for (const w of wheels) {
      w.node.rotation.x = angle.current;
      // front wheels follow the real steering angle, which includes counter-steer in a slide
      w.node.rotation.y = w.front ? clamp(carFx.delta * 4, -0.5, 0.5) : 0;
    }
    // brake lights: dim red while driving, blazing when the brake is down
    const target = carFx.braking ? 1 : 0;
    brake.current += (target - brake.current) * (1 - Math.exp(-Math.min(dt, 1 / 20) * (target ? 28 : 9)));
    const b = brake.current;
    // red all the time; braking makes the same red a lot brighter (and it blooms red, not white)
    tail.emissiveIntensity = 1.1 + b * 7.5;
    if (glowRef.current) glowRef.current.opacity = b * 0.14;
    if (spillRef.current) spillRef.current.opacity = b * 0.03;
  });

  return (
    <group>
      <primitive object={root} />

      {/* red glow off the rear light bar, and a wash of red on the road behind */}
      <mesh position={[0, 0.6, -2.4]} rotation-y={Math.PI} renderOrder={6}>
        <planeGeometry args={[2.3, 0.9]} />
        <meshBasicMaterial
          ref={glowRef}
          map={glowTex}
          color="#ff2010"
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
      <mesh position={[0, 0.07, -4.3]} rotation-x={-Math.PI / 2} renderOrder={6}>
        <planeGeometry args={[4.2, 6]} />
        <meshBasicMaterial
          ref={spillRef}
          map={glowTex}
          color="#ff1608"
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* the door windows: tinted glass, the same as the windscreen */}
      <mesh geometry={doorL} material={sideGlass} />
      <mesh geometry={doorR} material={sideGlass} />


    </group>
  );
}
