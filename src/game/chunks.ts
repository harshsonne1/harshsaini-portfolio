import * as THREE from "three";

/**
 * Instanced meshes the cheap way. A lap's worth of palms, kerbs or towers as one big instanced
 * mesh is drawn in full every frame, even the miles behind you. Here the instances are sorted
 * into square cells on the ground, one small instanced mesh per cell, each with its own
 * bounding sphere, so three.js skips every cell that is outside the view.
 */
export function chunkedInstances(
  geo: THREE.BufferGeometry,
  mat: THREE.Material | THREE.Material[],
  mats: THREE.Matrix4[],
  cols?: THREE.Color[],
  cell = 240,
) {
  const group = new THREE.Group();
  if (!mats.length) return group;
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  const buckets = new Map<number, number[]>();
  mats.forEach((mx, i) => {
    const e = mx.elements;
    const key = Math.floor(e[12] / cell) * 65537 + Math.floor(e[14] / cell);
    const list = buckets.get(key);
    if (list) list.push(i);
    else buckets.set(key, [i]);
  });
  for (const list of buckets.values()) {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((src, j) => {
      mesh.setMatrixAt(j, mats[src]);
      if (cols) mesh.setColorAt(j, cols[src]);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    // a little slack, for anything that sways or hangs outside its own geometry
    if (mesh.boundingSphere) mesh.boundingSphere.radius += 4;
    mesh.frustumCulled = true;
    group.add(mesh);
  }
  return group;
}
