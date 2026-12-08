import * as THREE from "three";
import { designLayout, type Seg } from "./layout";
import { setCityZones } from "./worldgen";

// Hush Drive track: a closed loop sampled into lookup tables so the car can
// live in "track space" (distance along the road + sideways offset) instead
// of world space. That keeps handling arcade-simple and makes boundaries,
// lap detection and prop placement trivial.

export const ROAD_HALF_WIDTH = 7.0;
const SAMPLES = 3600;

/** How far the car's centre can go before it meets the wall. */
const WALL_CENTRE_LIMIT = ROAD_HALF_WIDTH - 0.95;

export interface Track {
  length: number;
  count: number;
  step: number;
  pos: Float32Array; // x,y,z per sample
  tan: Float32Array; // unit tangent (3) per sample
  right: Float32Array; // unit right vector (3) per sample, tilted by the road's banking
  rightFlat: Float32Array; // the same, kept level, for scenery that should sit on the ground
  bank: Float32Array; // banking angle per sample, radians, + = right side higher
  curvature: Float32Array; // signed, +left
  /** Fills out with the world point, tangent and right at distance s. */
  sample(s: number, out: TrackSample): TrackSample;
  /** Curvature (1/m) at distance s, positive = turning left. */
  curvatureAt(s: number): number;
  /** Road grade at distance s: rise over run, positive = uphill. */
  slopeAt(s: number): number;
  /** Start and end of each flyover, metres along the lap. */
  bridges: [number, number][];
  /** 0 on land, 1 on the flyover, easing over its approaches. */
  bridgeAt(s: number): number;
  /** Start and end of each tunnel, metres along the lap. */
  tunnels: [number, number][];
  /** 0 in the open, 1 inside the tunnel, easing over its mouths. */
  tunnelAt(s: number): number;
  /** Compass direction (radians, atan2(x, z)) of the fixed sun for this track. */
  sunAz: number;
  /** Start and end of each stretch lined with city buildings. */
  cities: [number, number][];
  /** 0 in the open, 1 in the middle of a city stretch, easing in and out. */
  cityAt(s: number): number;
  /** Furthest sideways offset the car's centre may reach before hitting the wall. */
  limitAt(s: number, side: number): number;
  /** Banking angle at distance s, radians. Positive tilts the right side up (a left bend). */
  bankAt(s: number): number;
}

/** Banking per unit of curvature, and its cap. A corner of radius 52 m banks
 *  about 5 degrees; the long sweepers a degree or two. */
export const BANK_GAIN = 4.5;
export const BANK_MAX = 0.085;

export interface TrackSample {
  p: THREE.Vector3;
  t: THREE.Vector3;
  /** level right vector: for placing scenery on the ground */
  r: THREE.Vector3;
  /** right vector tilted with the road's banking: for the road, kerb and car */
  rb: THREE.Vector3;
  /** the road surface's normal (up, tilted by banking) */
  n: THREE.Vector3;
}

export function makeSample(): TrackSample {
  return {
    p: new THREE.Vector3(),
    t: new THREE.Vector3(),
    r: new THREE.Vector3(),
    rb: new THREE.Vector3(),
    n: new THREE.Vector3(),
  };
}

export function buildTrack(segments?: Seg[], elevation?: [number, number][]): Track {
  const layout = designLayout(segments, elevation);
  const points = layout.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(points, true, "centripetal");
  // the default arc-length table has only 200 divisions, about 15 m each on a
  // lap this long, which makes evenly spaced samples slightly uneven and shows
  // up as noise in the curvature; a fine table removes it
  curve.arcLengthDivisions = Math.max(8000, Math.round(layout.length * 1.3));
  curve.updateArcLengths();
  const length = curve.getLength();
  // about one sample every 1.85 m, however long the lap is
  const count = Math.max(SAMPLES, Math.round(length / 1.85));
  const step = length / count;

  const pos = new Float32Array(count * 3);
  const tan = new Float32Array(count * 3);
  const right = new Float32Array(count * 3);
  const rightFlat = new Float32Array(count * 3);
  const bank = new Float32Array(count);
  const curvature = new Float32Array(count);

  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  const t = new THREE.Vector3();
  const r = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    const u = i / count;
    curve.getPointAt(u, p);
    curve.getTangentAt(u, t).normalize();
    r.crossVectors(t, up).normalize();
    pos.set([p.x, p.y, p.z], i * 3);
    tan.set([t.x, t.y, t.z], i * 3);
    right.set([r.x, r.y, r.z], i * 3);
    rightFlat.set([r.x, r.y, r.z], i * 3);
  }

  // signed curvature in the ground plane: +left, -right
  for (let i = 0; i < count; i++) {
    const a = i * 3;
    const b = ((i + 1) % count) * 3;
    const cy = tan[a + 2] * tan[b] - tan[a] * tan[b + 2];
    curvature[i] = cy / step;
  }

  // Banking: the road rolls about its centreline in proportion to curvature, so
  // the outside of a bend rises. The tilted right vector replaces `right`, and
  // everything that follows the road surface (ribbons, kerbs, the car) reads it,
  // so they all share exactly the same frame and cannot drift apart.
  {
    const rf = new THREE.Vector3();
    const tt = new THREE.Vector3();
    const nn = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const beta = Math.max(-BANK_MAX, Math.min(BANK_MAX, BANK_GAIN * curvature[i]));
      bank[i] = beta;
      rf.set(rightFlat[i * 3], rightFlat[i * 3 + 1], rightFlat[i * 3 + 2]);
      tt.set(tan[i * 3], tan[i * 3 + 1], tan[i * 3 + 2]);
      nn.crossVectors(rf, tt).normalize(); // level up, along the slope
      const c = Math.cos(beta);
      const sn = Math.sin(beta);
      right.set([rf.x * c + nn.x * sn, rf.y * c + nn.y * sn, rf.z * c + nn.z * sn], i * 3);
    }
  }

  const wrap = (s: number) => ((s % length) + length) % length;

  function sample(s: number, out: TrackSample) {
    const f = wrap(s) / step;
    const i = Math.floor(f);
    const k = f - i;
    const a = (i % count) * 3;
    const b = ((i + 1) % count) * 3;
    // Position uses a cubic Hermite curve through the two table points, with
    // the stored tangents as slopes. Joining the points with straight lines
    // would put a tiny kink at every point, which the car and camera feel as
    // ripple at speed.
    const k2 = k * k;
    const k3 = k2 * k;
    const h00 = 2 * k3 - 3 * k2 + 1;
    const h10 = (k3 - 2 * k2 + k) * step;
    const h01 = -2 * k3 + 3 * k2;
    const h11 = (k3 - k2) * step;
    out.p.set(
      h00 * pos[a] + h10 * tan[a] + h01 * pos[b] + h11 * tan[b],
      h00 * pos[a + 1] + h10 * tan[a + 1] + h01 * pos[b + 1] + h11 * tan[b + 1],
      h00 * pos[a + 2] + h10 * tan[a + 2] + h01 * pos[b + 2] + h11 * tan[b + 2],
    );
    out.t
      .set(
        tan[a] + (tan[b] - tan[a]) * k,
        tan[a + 1] + (tan[b + 1] - tan[a + 1]) * k,
        tan[a + 2] + (tan[b + 2] - tan[a + 2]) * k,
      )
      .normalize();
    out.r.crossVectors(out.t, up).normalize();
    out.rb
      .set(
        right[a] + (right[b] - right[a]) * k,
        right[a + 1] + (right[b + 1] - right[a + 1]) * k,
        right[a + 2] + (right[b + 2] - right[a + 2]) * k,
      )
      .normalize();
    out.n.crossVectors(out.rb, out.t).normalize();
    return out;
  }

  function bankAt(s: number) {
    const f = wrap(s) / step;
    const i = Math.floor(f) % count;
    const j = (i + 1) % count;
    const k = f - Math.floor(f);
    return bank[i] + (bank[j] - bank[i]) * k;
  }

  function curvatureAt(s: number) {
    const f = wrap(s) / step;
    const i = Math.floor(f) % count;
    const j = (i + 1) % count;
    const k = f - Math.floor(f);
    return curvature[i] + (curvature[j] - curvature[i]) * k;
  }

  function slopeAt(s: number) {
    const f = wrap(s) / step;
    const i = Math.floor(f) % count;
    const j = (i + 1) % count;
    const k = f - Math.floor(f);
    const ty = tan[i * 3 + 1] + (tan[j * 3 + 1] - tan[i * 3 + 1]) * k;
    const th = Math.hypot(tan[i * 3], tan[i * 3 + 2]) || 1;
    return ty / th;
  }

  // how far inside a flyover or a tunnel (0 outside, 1 well inside), easing over the approaches
  const rangeAt = (ranges: [number, number][], ramp: number, lead: number) => (s: number) => {
    const w = wrap(s);
    let best = 0;
    for (const [r0, r1] of ranges) {
      const t = Math.min((w - (r0 - lead)) / ramp, (r1 + lead - w) / ramp);
      best = Math.max(best, Math.max(0, Math.min(1, t)));
    }
    return best * best * (3 - 2 * best);
  };
  const bridgeAt = rangeAt(layout.bridges, 90, 90);
  setCityZones(layout.cities);
  const cityAt = rangeAt(layout.cities, 120, 60);
  const tunnelAt = rangeAt(layout.tunnels, 22, 22 * 0.4);
  // Where the (fixed) sun stands: the compass direction the road faces for the largest share
  // of the open lap, so the sun is in front of you as often as the layout allows. The city
  // stretches and the tunnels do not count: there the sun is hidden behind the buildings and
  // the roof anyway, so they are free to face any way.
  let sunAz = 0;
  {
    let bestScore = -1;
    for (let k = 0; k < 180; k++) {
      const az = (k / 180) * Math.PI * 2;
      let score = 0;
      for (let i = 0; i < count; i += 4) {
        const sAt = i * step;
        if (cityAt(sAt) > 0.3 || tunnelAt(sAt) > 0.3) continue;
        const h = Math.atan2(tan[i * 3], tan[i * 3 + 2]);
        const d = Math.abs(Math.atan2(Math.sin(h - az), Math.cos(h - az)));
        // in the frame while within about 35 degrees of the heading; in the middle counts most
        // the opening straight and first corner count triple: that is where everyone looks first
        if (d < 0.62) score += (0.4 + 0.6 * (1 - d / 0.62)) * (sAt < 1000 ? 3 : 1);
      }
      if (score > bestScore) {
        bestScore = score;
        sunAz = az;
      }
    }
  }

  function limitAt() {
    return WALL_CENTRE_LIMIT;
  }

  return { bridges: layout.bridges, bridgeAt, sunAz, tunnels: layout.tunnels, tunnelAt, cities: layout.cities, cityAt, length, count, step, pos, tan, right, rightFlat, bank, curvature, sample, curvatureAt, slopeAt, bankAt, limitAt };
}

/** Flat ribbon mesh for the road surface (plus a wider verge strip). */
export function buildRibbon(
  track: Track,
  halfWidth: number,
  yOffset = 0,
  lateral = 0, // shifts the whole strip sideways (for edge lines)
): THREE.BufferGeometry {
  const n = track.count;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const k = (i % n) * 3;
    const rx = track.right[k];
    const ry = track.right[k + 1];
    const rz = track.right[k + 2];
    const px = track.pos[k] + rx * lateral;
    const py = track.pos[k + 1] + yOffset + ry * lateral;
    const pz = track.pos[k + 2] + rz * lateral;
    const v = i * 2 * 3;
    positions[v] = px - rx * halfWidth;
    positions[v + 1] = py - ry * halfWidth;
    positions[v + 2] = pz - rz * halfWidth;
    positions[v + 3] = px + rx * halfWidth;
    positions[v + 4] = py + ry * halfWidth;
    positions[v + 5] = pz + rz * halfWidth;
    const u = i * 2 * 2;
    uvs[u] = 0;
    uvs[u + 1] = i * track.step;
    uvs[u + 2] = 1;
    uvs[u + 3] = i * track.step;
    if (i < n) {
      const a = i * 2;
      // wound so the surface faces up (forward x right points down here)
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** A vertical wall running along the road at a sideways offset. */
export function buildWall(
  track: Track,
  lateral: number,
  height: number,
): THREE.BufferGeometry {
  const n = track.count;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const indices: number[] = [];
  for (let i = 0; i <= n; i++) {
    const k = (i % n) * 3;
    const x = track.pos[k] + track.right[k] * lateral;
    const y = track.pos[k + 1] + track.right[k + 1] * lateral;
    const z = track.pos[k + 2] + track.right[k + 2] * lateral;
    const v = i * 2 * 3;
    positions.set([x, y, z, x, y + height, z], v);
    if (i < n) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  g.setIndex(indices);
  return g;
}
