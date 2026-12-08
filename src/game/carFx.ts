import * as THREE from "three";

// Live values the game loop shares with the car model and the effects, so the
// wheels can spin, the tyres can leave marks and smoke, and none of it needs
// React to re-render.
export const carFx = {
  v: 0,
  steer: 0,
  drift: 0,
  /** the brake pedal is down (set by the game loop) */
  braking: false,
  /** -1..1: how far the car is sliding, signed by the side (+ = right); drives counter-steer */
  slide: 0,
  /** front wheel angle, radians (+ = right) */
  delta: 0,
  /** 0..1 wall contact, and which side (-1 left, +1 right) */
  hit: 0,
  wallSide: 1,
  /** the car's left axis along the road surface, world space, for spreading marks across a tyre */
  axis: new THREE.Vector3(),
  /** rear wheel contact points in world space, laid ON the road surface */
  rl: new THREE.Vector3(),
  rr: new THREE.Vector3(),
  /** front tyre contact points, the same way round as rl and rr */
  fl: new THREE.Vector3(),
  fr: new THREE.Vector3(),
  /** bumped on restart so the skid marks clear */
  reset: 0,
};
