"use client";

import { useMemo } from "react";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { ROAD_HALF_WIDTH, makeSample, type Track } from "./track";
import { CURB_W, WALL_AT } from "./physics";
import { GROUND_DROP, mulberry32, shoreWidth } from "./worldgen";
import { addRim } from "./rim";
import { chunkedInstances } from "./chunks";

// Track dressing built from Kenney's Racing Kit (CC0, https://kenney.nl): kerb
// blocks, guard rails, the start gantry, flags, grandstands, pit garages,
// billboards and street lamps. The pieces come with a built-in tile offset and
// flat colours; each is re-centred on load and recoloured to the game's dusk.

const NAMES = [
  "barrierRed",
  "barrierWhite",
  "railDouble",
  "billboard",
  "lightPostModern",
  "overheadLights",
  "flagCheckers",
  "grandStandCovered",
  "grandStand",
  "pitsGarage",
  "pitsOffice",
  "tent",
  "bannerTowerRed",
  "radarEquipment",
] as const;
type Name = (typeof NAMES)[number];
const url = (n: string) => `/models/kit/${n}.glb`;
NAMES.forEach((n) => useGLTF.preload(url(n)));

const UP = new THREE.Vector3(0, 1, 0);
const hdr = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k);

interface Part {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
}
interface Piece {
  parts: Part[];
  size: THREE.Vector3;
}

/** Bake the node transforms, then sit the piece on the ground, centred in x and z. */
function buildPiece(scene: THREE.Object3D): Piece {
  scene.updateMatrixWorld(true);
  const parts: Part[] = [];
  const box = new THREE.Box3();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    g.computeBoundingBox();
    box.union(g.boundingBox!);
    parts.push({ geo: g, mat: m.material as THREE.Material });
  });
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  parts.forEach((p) => p.geo.translate(-cx, -box.min.y, -cz));
  return { parts, size: box.getSize(new THREE.Vector3()) };
}

// ------------------------------------------------------------ recolouring

function banner(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const g = c.getContext("2d")!;
  const sky = g.createLinearGradient(0, 0, 0, 512);
  sky.addColorStop(0, "#2a0f5a");
  sky.addColorStop(0.6, "#b0407e");
  sky.addColorStop(1, "#ff8a5a");
  g.fillStyle = sky;
  g.fillRect(0, 0, 1024, 512);
  // a low sun and a line of palms
  g.fillStyle = "#ffcf8a";
  g.beginPath();
  g.arc(740, 330, 120, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#3a1458";
  g.fillRect(0, 380, 1024, 132);
  g.strokeStyle = "#240a3c";
  g.lineWidth = 10;
  for (const x of [90, 190, 880, 960]) {
    g.beginPath();
    g.moveTo(x, 470);
    g.quadraticCurveTo(x + 20, 360, x + 50, 300);
    g.stroke();
    for (let a = -3; a <= 3; a++) {
      g.beginPath();
      g.moveTo(x + 50, 300);
      g.quadraticCurveTo(x + 50 + a * 26, 270, x + 50 + a * 46, 320);
      g.stroke();
    }
  }
  g.textAlign = "center";
  g.shadowColor = "#ff4fb0";
  g.shadowBlur = 30;
  g.fillStyle = "#fff";
  g.font = 'italic 700 96px "Snell Roundhand","Brush Script MT",cursive';
  g.fillText("Come visit", 380, 170);
  g.font = '900 170px Impact,"Arial Black",sans-serif';
  g.fillStyle = "#ffd3f4";
  g.fillText("HUSH BAY", 512, 330);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false; // glTF UV convention
  // the face quad uses UVs in v = [-1, 0] with a repeating sampler, like the original image
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function makeStyler() {
  const cache = new Map<string, THREE.Material>();
  const art = banner();
  return (src: THREE.Material, piece: Name): THREE.Material => {
    // the kerb blocks are dark plum, two close shades, so the road edge reads as a
    // quiet dark barrier with the glowing neon on top, not as loud stripes
    if (piece === "barrierRed" || piece === "barrierWhite") {
      const k = `kerb:${piece}`;
      const have = cache.get(k);
      if (have) return have;
      const m = addRim(
        new THREE.MeshStandardMaterial({
          flatShading: true,
          roughness: 0.9,
          color: piece === "barrierRed" ? "#2b1340" : "#341a4c",
          emissive: "#1a0a2a",
          emissiveIntensity: 0.5,
        }),
        "#ff7ab0",
        0.35,
        3,
      );
      cache.set(k, m);
      return m;
    }
    const n = (src as THREE.Material).name;
    const key = `${piece === "lightPostModern" ? "lamp" : "x"}:${n}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const std = (p: THREE.MeshStandardMaterialParameters) =>
      new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.85, ...p });
    let out: THREE.Material;
    if (n === "grey" && piece === "lightPostModern") out = new THREE.MeshBasicMaterial({ color: hdr("#ffb25a", 3.4), toneMapped: false });
    else if (n === "grey") out = addRim(std({ color: "#8266c0", emissive: "#2a1458", emissiveIntensity: 0.4 }), "#ff9a6a", 0.5, 2.6);
    else if (n === "red") out = addRim(std({ color: "#c42a58", emissive: "#d02050", emissiveIntensity: 0.4 }), "#ff9a6a", 0.4, 3);
    else if (n === "road") out = std({ color: "#1d1034" });
    else if (n === "grass") out = std({ color: "#4a2a78" });
    else if (n === "bark") out = std({ color: "#4a1c30" });
    else if (n === "glass") out = std({ color: "#120838", roughness: 0.1, metalness: 0.7, transparent: true, opacity: 0.85 });
    else if (n === "pylon") out = std({ color: "#ff7a2a", emissive: "#ff5a10", emissiveIntensity: 0.6 });
    else if (n === "net") out = std({ color: "#c9b8ff", transparent: true, opacity: 0.35, side: THREE.DoubleSide });
    else if (n === "tankco") out = new THREE.MeshBasicMaterial({ map: art, toneMapped: false });
    else if (n === "checkers") out = new THREE.MeshBasicMaterial({ map: (src as THREE.MeshStandardMaterial).map, toneMapped: false });
    else if (n === "_defaultMat" && piece === "lightPostModern") out = std({ color: "#2a1450" });
    else out = std({ color: "#e0d2ff", emissive: "#2a1458", emissiveIntensity: 0.45 });
    cache.set(key, out);
    return out;
  };
}

// --------------------------------------------------------------- placement

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const place = (x: number, y: number, z: number, yaw: number, sx: number, sy = sx, sz = sx) => {
  _p.set(x, y, z);
  _q.setFromAxisAngle(UP, yaw);
  _s.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_p, _q, _s);
};
const _bm = new THREE.Matrix4();
const _bs = new THREE.Matrix4();
/** place with a full frame: model +x along tx, +y along ny, +z along rz */
const placeFrame = (
  p: THREE.Vector3,
  tx: THREE.Vector3,
  ny: THREE.Vector3,
  rz: THREE.Vector3,
  sx: number,
  sy: number,
  sz: number,
) => _bm.makeBasis(tx, ny, rz).setPosition(p).clone().multiply(_bs.makeScale(sx, sy, sz));
/** yaw that turns the model's +x axis along direction d */
const alongX = (d: THREE.Vector3) => Math.atan2(-d.z, d.x);
/** yaw that turns the model's +z axis along direction d */
const facingZ = (d: THREE.Vector3) => Math.atan2(d.x, d.z);

function instancesOf(piece: Piece, name: Name, style: ReturnType<typeof makeStyler>, mats: THREE.Matrix4[]) {
  const grp = new THREE.Group();
  if (!mats.length) return grp;
  for (const part of piece.parts) grp.add(chunkedInstances(part.geo, style(part.mat, name), mats));
  return grp;
}

// ---------------------------------------------------------------- component

export function KitDressing({ track, gantryS }: { track: Track; gantryS: number }) {
  const gltfs = useGLTF(NAMES.map(url)) as { scene: THREE.Object3D }[];

  const group = useMemo(() => {
    const pieces = {} as Record<Name, Piece>;
    NAMES.forEach((n, i) => (pieces[n] = buildPiece(gltfs[i].scene)));
    const style = makeStyler();
    const sample = makeSample();
    const grp = new THREE.Group();
    const L = track.length;
    const rnd = mulberry32(2026);

    // ---- kerb: red and white blocks along both edges, with the neon tube on top
    {
      const red: THREE.Matrix4[] = [];
      const white: THREE.Matrix4[] = [];
      const bl = 2.05;
      const sz = pieces.barrierRed.size;
      for (let i = 0, s = 0; s < L; s += 2, i++) {
        track.sample(s + 1, sample);
        for (const side of [-1, 1]) {
          const lat = side * (ROAD_HALF_WIDTH + CURB_W / 2);
          // the blocks follow the banked road surface: along the tangent, up the
          // surface normal, across the tilted right vector
          const p = sample.p.clone().addScaledVector(sample.rb, lat);
          const mx = placeFrame(p, sample.t, sample.n, sample.rb, bl / sz.x, 0.4 / sz.y, (CURB_W - 0.04) / sz.z);
          (i % 2 === 0 ? red : white).push(mx);
        }
      }
      grp.add(instancesOf(pieces.barrierRed, "barrierRed", style, red));
      grp.add(instancesOf(pieces.barrierWhite, "barrierWhite", style, white));
    }

    // ---- guard rail behind the kerb on the outside of every bend
    {
      const rails: THREE.Matrix4[] = [];
      const sz = pieces.railDouble.size;
      const long = Math.max(sz.x, sz.z);
      for (let s = 12; s < L - 12; s += 4) {
        if (track.tunnelAt(s) > 0.02) continue;
        const k = track.curvatureAt(s + 2);
        if (Math.abs(k) < 0.0045) continue;
        track.sample(s + 2, sample);
        const side = Math.sign(k);
        const p = sample.p.clone().addScaledVector(sample.r, side * (WALL_AT + 0.9));
        const yaw = alongX(sample.t) + (sz.z > sz.x ? Math.PI / 2 : 0);
        rails.push(place(p.x, p.y - GROUND_DROP * 0.7, p.z, yaw, 4.05 / long, 1.05 / sz.y, 4.05 / long));
      }
      grp.add(instancesOf(pieces.railDouble, "railDouble", style, rails));
    }

    // ---- street lamps: arms reaching over the road, alternating sides
    {
      const lamps: THREE.Matrix4[] = [];
      const sz = pieces.lightPostModern.size;
      let n = 0;
      for (let s = 40; s < L - 30; s += 44) {
        if (Math.abs(s - gantryS) < 40 || track.tunnelAt(s) > 0.02) continue;
        const side = n++ % 2 === 0 ? 1 : -1;
        track.sample(s, sample);
        const p = sample.p.clone().addScaledVector(sample.r, side * (WALL_AT + 0.9));
        const toRoad = sample.r.clone().multiplyScalar(-side);
        const k = 8.6 / sz.y;
        lamps.push(place(p.x, p.y - GROUND_DROP, p.z, facingZ(toRoad), k));
      }
      grp.add(instancesOf(pieces.lightPostModern, "lightPostModern", style, lamps));
      // a bright strip under each arm, since the model's own lamp head is tiny
      const strips: THREE.Matrix4[] = [];
      n = 0;
      for (let s = 40; s < L - 30; s += 44) {
        if (Math.abs(s - gantryS) < 40 || track.tunnelAt(s) > 0.02) continue;
        const side = n++ % 2 === 0 ? 1 : -1;
        track.sample(s, sample);
        const toRoad = sample.r.clone().multiplyScalar(-side);
        const p = sample.p.clone().addScaledVector(sample.r, side * (WALL_AT + 0.9)).addScaledVector(toRoad, 1.5);
        strips.push(place(p.x, p.y + 8.35 - GROUND_DROP, p.z, facingZ(toRoad), 0.18, 0.1, 1.9));
      }
      const glow = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshBasicMaterial({ color: hdr("#ffb25a", 3.6), toneMapped: false }),
        Math.max(1, strips.length),
      );
      glow.count = strips.length;
      strips.forEach((mx, i) => glow.setMatrixAt(i, mx));
      glow.frustumCulled = false;
      grp.add(glow);
      // a soft halo around each lamp: a camera-facing glow point, so the light seems to
      // spill into the air rather than sit on the arm as a bare bar
      const halo = new THREE.BufferGeometry();
      const hp = new Float32Array(strips.length * 3);
      const hv = new THREE.Vector3();
      strips.forEach((mx, i) => {
        hv.setFromMatrixPosition(mx);
        hp.set([hv.x, hv.y - 0.1, hv.z], i * 3);
      });
      halo.setAttribute("position", new THREE.BufferAttribute(hp, 3));
      const hc = document.createElement("canvas");
      hc.width = hc.height = 128;
      const hg = hc.getContext("2d")!;
      const grad = hg.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0, "rgba(255,200,120,1)");
      grad.addColorStop(0.25, "rgba(255,150,80,0.55)");
      grad.addColorStop(0.6, "rgba(255,90,140,0.14)");
      grad.addColorStop(1, "rgba(255,80,160,0)");
      hg.fillStyle = grad;
      hg.fillRect(0, 0, 128, 128);
      const haloMat = new THREE.PointsMaterial({
        map: new THREE.CanvasTexture(hc),
        size: 26,
        sizeAttenuation: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        opacity: 0.8,
      });
      const haloPts = new THREE.Points(halo, haloMat);
      haloPts.frustumCulled = false;
      grp.add(haloPts);
    }

    // ---- billboards with our own art, facing oncoming traffic
    {
      const boards: THREE.Matrix4[] = [];
      const sz = pieces.billboard.size;
      let n = 0;
      for (let s = 120; s < L - 80; s += 1) {
        if (Math.abs(s - gantryS) < 90 || track.bridgeAt(s) > 0.02 || track.tunnelAt(s) > 0.02 || track.cityAt(s) > 0.02) continue;
        if (n >= 12) break;
        const D = shoreWidth(s);
        if (D < 22) continue;
        if (s < 120 + n * 480) continue;
        const side = n % 2 === 0 ? 1 : -1;
        track.sample(s, sample);
        const p = sample.p.clone().addScaledVector(sample.r, side * (WALL_AT + 6.5));
        const k = 7.5 / sz.x;
        // the printed face looks down +z, so turn +z back towards the oncoming car
        boards.push(place(p.x, p.y - GROUND_DROP, p.z, facingZ(sample.t.clone().negate()), k));
        n++;
      }
      grp.add(instancesOf(pieces.billboard, "billboard", style, boards));
    }

    // ---- the start: gantry overhead, flags, grandstands and pit garages
    {
      track.sample(gantryS, sample);
      const o = pieces.overheadLights.size;
      const g = (ROAD_HALF_WIDTH * 2 + CURB_W * 2 + 0.6) / o.x;
      grp.add(
        instancesOf(pieces.overheadLights, "overheadLights", style, [
          place(sample.p.x, sample.p.y, sample.p.z, alongX(sample.r), g),
        ]),
      );

      const flags: THREE.Matrix4[] = [];
      const fs = pieces.flagCheckers.size;
      for (const side of [-1, 1]) {
        for (const ds of [-9, 9]) {
          track.sample(gantryS + ds, sample);
          const p = sample.p.clone().addScaledVector(sample.r, side * (WALL_AT + 1.2));
          flags.push(place(p.x, p.y - GROUND_DROP, p.z, facingZ(sample.r.clone().multiplyScalar(-side)), 5.6 / fs.y));
        }
      }
      grp.add(instancesOf(pieces.flagCheckers, "flagCheckers", style, flags));

      // grandstands on one side of the start straight, pits on the other
      const stands: THREE.Matrix4[] = [];
      const pits: THREE.Matrix4[] = [];
      const offices: THREE.Matrix4[] = [];
      const tents: THREE.Matrix4[] = [];
      const gs = pieces.grandStandCovered.size;
      const pg = pieces.pitsGarage.size;
      for (let i = 0; i < 3; i++) {
        track.sample(gantryS + 8 + i * 12.5, sample);
        const side = -1;
        const p = sample.p.clone().addScaledVector(sample.r, side * (WALL_AT + 3 + 6));
        // the stand opens towards +z in the model: turn that towards the road
        stands.push(place(p.x, p.y - GROUND_DROP, p.z, facingZ(sample.r.clone().multiplyScalar(-side)), 12.4 / gs.x));
      }
      for (let i = 0; i < 4; i++) {
        track.sample(gantryS - 14 + i * 12, sample);
        const side = 1;
        const p = sample.p.clone().addScaledVector(sample.r, side * (WALL_AT + 3 + 5));
        const mx = place(p.x, p.y - GROUND_DROP, p.z, facingZ(sample.r.clone().multiplyScalar(-side)), 11 / pg.x);
        (i === 3 ? offices : pits).push(mx);
      }
      for (let i = 0; i < 2; i++) {
        track.sample(gantryS + 60 + i * 14, sample);
        const p = sample.p.clone().addScaledVector(sample.r, 1 * (WALL_AT + 3 + 5));
        tents.push(place(p.x, p.y - GROUND_DROP, p.z, facingZ(sample.r.clone().multiplyScalar(-1)), 11 / pieces.tent.size.x));
      }
      grp.add(instancesOf(pieces.grandStandCovered, "grandStandCovered", style, stands));
      grp.add(instancesOf(pieces.pitsGarage, "pitsGarage", style, pits));
      grp.add(instancesOf(pieces.pitsOffice, "pitsOffice", style, offices));
      grp.add(instancesOf(pieces.tent, "tent", style, tents));
      void rnd;
    }
    return grp;
  }, [gltfs, track, gantryS]);

  return <primitive object={group} />;
}
