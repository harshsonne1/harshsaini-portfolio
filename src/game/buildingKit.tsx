"use client";

import * as THREE from "three";
import { useGLTF } from "@react-three/drei";

// The buildings come from the supplied low-poly pack: eight buildings in one file, each with its
// own photographic facade textures. Here they are made ready for the game: each one is turned
// into a model (its parts and its size). The materials are left as the pack made them.

export const BUILDINGS_URL = "/models/buildings.glb";
useGLTF.preload(BUILDINGS_URL);

export interface Model {
  name: string;
  /** the model's own size, in its own units */
  w: number;
  h: number;
  d: number;
  leaves: { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }[];
}

/** The pack's own materials are used as they come: its photographic facades, lit by the game's
 *  own sun, sky and ambient light, so the buildings take on the light of the scene (and go dark
 *  with it in a city stretch) instead of being repainted. */
function packMaterial(src: THREE.MeshStandardMaterial) {
  const mat = src.clone();
  mat.side = THREE.FrontSide;
  mat.envMapIntensity = 0;
  return mat;
}

/** Turns the loaded pack into models, ready to be instanced. */
export function modelsFrom(scene: THREE.Object3D): Record<string, Model> {
  scene.updateMatrixWorld(true);
  const out: Record<string, Model> = {};
  // the file nests each building under a parent named after the pack's own naming: the
  // buildings are the nodes called bldg_A to bldg_H
  const tops: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (o.name.startsWith("bldg_")) tops.push(o);
  });
  for (const top of tops) {
    const box = new THREE.Box3().setFromObject(top);
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const leaves: Model["leaves"] = [];
    top.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const geo = m.geometry.clone().applyMatrix4(m.matrixWorld);
      geo.translate(-centre.x, -box.min.y, -centre.z);
      const base = m.material as THREE.MeshStandardMaterial;
      leaves.push({ geo, mat: packMaterial(base) });
    });
    out[top.name.replace("bldg_", "")] = { name: top.name, w: size.x, h: size.y, d: size.z, leaves };
  }
  return out;
}

export function useBuildings() {
  const gltf = useGLTF(BUILDINGS_URL);
  return gltf.scene;
}
