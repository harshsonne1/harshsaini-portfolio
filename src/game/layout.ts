// Hush Drive track layout.
//
// The circuit is designed as a sequence of straights and arcs with chosen
// radii, so every corner is a deliberate piece of the lap rather than whatever
// a spline happened to do. The loop is closed exactly: the final arc takes up
// whatever turning is left over to make a full 360 degrees, and two marked
// straights are solved for so the path returns to the start.
//
// Corner speed guide for the arcade handling in physics.ts: the fastest you
// can take a bend is roughly 0.62 x radius in m/s. So r 200+ is flat out,
// r ~100 means lifting, and r ~50 means braking hard.

export type Seg =
  | { k: "S"; len: number; bridge?: boolean; tunnel?: boolean; city?: boolean }
  | { k: "S?"; city?: boolean } // straight whose length is solved to close the loop
  | { k: "A"; r: number; deg: number; bridge?: boolean; tunnel?: boolean } // deg: + left, - right
  | { k: "CLOSE"; r: number }; // arc that takes the remaining turning

// The lap was found by searching the straight lengths and which two straights
// are solved, so that the loop closes with sensible lengths and never comes
// near itself. Corners are the deliberate part: the tight left over the first
// crest, the esses, the sweepers, the flyover and its two big arcs, the
// chicane and the flowing S through the headland.
export const BASE_SEGMENTS: Seg[] = [
  { k: "S", len: 506 }, // launch straight, start line sits near the front
  { k: "A", r: 260, deg: -32 }, // fast right sweeper, flat out
  { k: "S?" }, // long run up the hill
  { k: "A", r: 120, deg: 80 }, // first braking zone: medium left
  { k: "S?" },
  { k: "A", r: 60, deg: 110 }, // tight left over the crest: brake hard
  { k: "A", r: 130, deg: -42 }, // esses: right, left, right
  { k: "A", r: 130, deg: 66 },
  { k: "A", r: 130, deg: -46 },
  { k: "S", len: 373, tunnel: true }, // downhill to the shore, through the tunnel
  { k: "A", r: 220, deg: 70 }, // long left sweeper, flat out
  { k: "S", len: 330, city: true },
  { k: "A", r: 300, deg: -55, bridge: true }, // sweeping right onto the flyover
  { k: "S", len: 432, bridge: true }, // the flyover, out over the sea
  { k: "A", r: 300, deg: 55, bridge: true }, // and back to land
  { k: "S", len: 134 },
  { k: "A", r: 95, deg: -42 }, // chicane
  { k: "A", r: 95, deg: 42 },
  { k: "S", len: 243 },
  { k: "A", r: 90, deg: 100 }, // tight-ish left
  { k: "S", len: 368, city: true },
  { k: "A", r: 150, deg: -50 }, // a flowing S through the headland
  { k: "A", r: 150, deg: 50 },
  { k: "S", len: 262 },
  { k: "CLOSE", r: 170 },
];

// elevation keyframes: [distance fraction, metres]. Interpolated smoothly and
// periodic. The lap climbs the long hill to a crest over the tight left, drops
// to the shore, then lifts the road well clear of the water for the flyover,
// before a rolling run home. Grades stay under about 9%.
export const RACE_ELEVATION: [number, number][] = [
  [0.0, 0],
  [0.05, 0],
  [0.12, 6],
  [0.2, 14],
  [0.3, 36],
  [0.38, 58], // crest over the tight left
  [0.43, 48],
  [0.48, 30],
  [0.53, 10],
  [0.58, 28],
  [0.64, 50], // the flyover, high above the water
  [0.69, 50],
  [0.74, 34],
  [0.79, 16],
  [0.84, 10],
  [0.9, 22],
  [0.95, 10],
  [0.985, 1],
];

const rad = (d: number) => (d * Math.PI) / 180;
const dir = (h: number): [number, number] => [-Math.sin(h), -Math.cos(h)];

export interface Layout {
  points: [number, number, number][];
  /** start and end of each flyover, metres along the lap */
  bridges: [number, number][];
  /** start and end of each tunnel, metres along the lap */
  tunnels: [number, number][];
  /** start and end of each stretch lined with city buildings, metres along the lap */
  cities: [number, number][];
  length: number;
  straights: number[];
  closeDeg: number;
}

/** Smooth 1-D value noise in -1..1 that repeats every `period` units, so it loops round the lap. */
function wrapNoise(x: number, period: number, seed: number) {
  const hash = (i: number) => {
    const k = ((i % period) + period) % period;
    const h = Math.sin((k + 1) * 127.1 + seed * 311.7) * 43758.5453;
    return (h - Math.floor(h)) * 2 - 1;
  };
  const i = Math.floor(x);
  const t = x - i;
  const e = t * t * (3 - 2 * t);
  return hash(i) * (1 - e) + hash(i + 1) * e;
}

function elevation(frac: number, ELEVATION: [number, number][], total = 0) {
  const n = ELEVATION.length;
  const f = ((frac % 1) + 1) % 1;
  let i = 0;
  while (i < n - 1 && f >= ELEVATION[i + 1][0]) i++;
  const a = ELEVATION[i];
  const b = i === n - 1 ? [1, ELEVATION[0][1]] : ELEVATION[i + 1];
  const t = (f - a[0]) / (b[0] - a[0]);
  const e = (1 - Math.cos(Math.PI * t)) / 2;
  let y = a[1] + (b[1] - a[1]) * e;
  // Natural, uneven rolling ground on top of the big climbs: long swells of different sizes
  // that come and go, so some stretches are nearly flat and others rise and fall over crests
  // you cannot see over. Smooth value noise that wraps round the lap, so it still closes, and
  // it fades out at the start line so the grid and the launch straight stay as they were.
  if (total > 0) {
    const fade = Math.min(1, Math.max(0, (f - 0.045) / 0.05)) * Math.min(1, Math.max(0, (0.975 - f) / 0.03));
    const big = Math.max(3, Math.round(total / 520));
    const small = Math.max(5, Math.round(total / 210));
    const mix = Math.max(3, Math.round(total / 1500));
    const swell = 0.35 + 0.95 * Math.max(0, wrapNoise(f * mix, mix, 5)) ** 0.8; // how lively this stretch is
    y += fade * swell * (5.2 * wrapNoise(f * big, big, 1) + 2.0 * wrapNoise(f * small, small, 2));
  }
  return y;
}

export function designLayout(SEGMENTS: Seg[] = BASE_SEGMENTS, ELEVATION: [number, number][] = RACE_ELEVATION): Layout {
  const known = SEGMENTS.filter((s): s is Extract<Seg, { k: "A" }> => s.k === "A");
  const turned = known.reduce((a, s) => a + s.deg, 0);
  const closeDeg = 360 - turned;

  // pass 1: headings at the start of each segment
  let h = 0;
  const starts: number[] = [];
  const arcs: { r: number; deg: number }[] = [];
  for (const s of SEGMENTS) {
    starts.push(h);
    if (s.k === "A") {
      arcs.push(s);
      h += rad(s.deg);
    } else if (s.k === "CLOSE") {
      arcs.push({ r: s.r, deg: closeDeg });
      h += rad(closeDeg);
    }
  }

  // pass 2: displacement of everything that has a fixed length
  let dx = 0;
  let dz = 0;
  const unknown: number[] = [];
  SEGMENTS.forEach((s, i) => {
    const h0 = starts[i];
    if (s.k === "S") {
      const [ux, uz] = dir(h0);
      dx += ux * s.len;
      dz += uz * s.len;
    } else if (s.k === "S?") {
      unknown.push(i);
    } else {
      const deg = s.k === "A" ? s.deg : closeDeg;
      const r = s.r;
      const d = rad(deg);
      const kappa = Math.sign(d) / r;
      dx += (Math.cos(h0 + d) - Math.cos(h0)) / kappa;
      dz += -(Math.sin(h0 + d) - Math.sin(h0)) / kappa;
    }
  });

  // solve L1*u1 + L2*u2 = -(dx,dz)
  const [u1x, u1z] = dir(starts[unknown[0]]);
  const [u2x, u2z] = dir(starts[unknown[1]]);
  const det = u1x * u2z - u1z * u2x;
  const L1 = (-dx * u2z + dz * u2x) / det;
  const L2 = (-u1x * dz + u1z * dx) / det;
  const lens = [L1, L2];

  // pass 3: build the path from a curvature signal that eases in and out.
  //
  // The segments above describe the lap with abrupt changes: a straight turns
  // into a corner of radius r in a single step. Driven at speed, that is a
  // sudden sideways shove and a sudden snap of the camera. So the curvature is
  // laid out along the lap, smoothed with a raised-cosine window (a clothoid-
  // like ease), and the path is integrated from that. Smoothing is circular and
  // normalised, so the total turning stays exactly 360 degrees; the position
  // closure it disturbs is put right again by nudging the two solved straights.
  const DS = 1; // metres per sample
  const EASE = 90; // length over which a corner eases in and out, metres
  const half = Math.round(EASE / DS / 2);
  const kernel: number[] = [];
  for (let j = -half; j <= half; j++) kernel.push(0.5 * (1 + Math.cos((Math.PI * j) / (half + 1))));
  const ksum = kernel.reduce((a2, b2) => a2 + b2, 0);

  const buildPath = (solved: number[]) => {
    const ks: number[] = [];
    const solvedAt: { start: number; n: number }[] = [];
    let u = 0;
    for (const seg of SEGMENTS) {
      if (seg.k === "S" || seg.k === "S?") {
        const len = seg.k === "S" ? seg.len : Math.max(10, solved[u++]);
        const n = Math.max(1, Math.round(len / DS));
        if (seg.k === "S?") solvedAt.push({ start: ks.length, n });
        for (let i = 0; i < n; i++) ks.push(0);
      } else {
        const deg = seg.k === "A" ? seg.deg : closeDeg;
        const len = Math.abs(rad(deg)) * seg.r;
        const n = Math.max(1, Math.round(len / DS));
        const k = rad(deg) / (n * DS); // heading change per metre, signed
        for (let i = 0; i < n; i++) ks.push(k);
      }
    }
    const N = ks.length;
    const sm: number[] = new Array(N);
    for (let i = 0; i < N; i++) {
      let acc = 0;
      for (let j = -half; j <= half; j++) acc += kernel[j + half] * ks[(i + j + N) % N];
      sm[i] = acc / ksum;
    }
    const xs: number[] = [0];
    const zs: number[] = [0];
    const hs: number[] = [0];
    let th = 0;
    let px = 0;
    let pz = 0;
    for (let i = 0; i < N; i++) {
      const [ux, uz] = dir(th + (sm[i] * DS) / 2);
      px += ux * DS;
      pz += uz * DS;
      th += sm[i] * DS;
      xs.push(px);
      zs.push(pz);
      hs.push(th);
    }
    return { xs, zs, hs, N, solvedAt };
  };

  let path = buildPath(lens);
  for (let it = 0; it < 24; it++) {
    const ex = path.xs[path.N];
    const ez = path.zs[path.N];
    if (Math.hypot(ex, ez) < 0.35) break;
    const [a1, a2] = path.solvedAt;
    const [v1x, v1z] = dir(path.hs[a1.start + Math.floor(a1.n / 2)]);
    const [v2x, v2z] = dir(path.hs[a2.start + Math.floor(a2.n / 2)]);
    const dt = v1x * v2z - v1z * v2x;
    lens[0] += (-ex * v2z + ez * v2x) / dt;
    lens[1] += (-v1x * ez + v1z * ex) / dt;
    path = buildPath(lens);
  }

  // whatever tiny closure error is left (well under a metre) is spread evenly
  // round the whole lap, so the loop closes exactly with no kink at the seam
  const ex = path.xs[path.N];
  const ez = path.zs[path.N];
  for (let i = 0; i <= path.N; i++) {
    path.xs[i] -= (ex * i) / path.N;
    path.zs[i] -= (ez * i) / path.N;
  }

  const total = path.N * DS;
  const every = 2; // a control point every 2 m: the spline only has to join them up
  const points: [number, number, number][] = [];
  for (let i = 0; i < path.N; i += every) {
    points.push([path.xs[i], elevation(i / path.N, ELEVATION, total), path.zs[i]]);
  }
  // where the flyover sits, from the segment lengths (the smoothing barely moves it)
  let acc = 0;
  let u2 = 0;
  const bridges: [number, number][] = [];
  const tunnels: [number, number][] = [];
  let inBridge = false;
  let inTunnel = false;
  const cities: [number, number][] = [];
  let inCity = false;
  for (const seg of SEGMENTS) {
    const len =
      seg.k === "S" ? seg.len : seg.k === "S?" ? lens[u2++] : Math.abs(rad(seg.k === "A" ? seg.deg : closeDeg)) * seg.r;
    const isBridge = "bridge" in seg && !!seg.bridge;
    const isTunnel = "tunnel" in seg && !!seg.tunnel;
    if (isBridge) {
      if (!inBridge) bridges.push([acc, acc + len]);
      else bridges[bridges.length - 1][1] = acc + len;
    }
    if (isTunnel) {
      if (!inTunnel) tunnels.push([acc, acc + len]);
      else tunnels[tunnels.length - 1][1] = acc + len;
    }
    const isCity = "city" in seg && !!seg.city;
    if (isCity) {
      if (!inCity) cities.push([acc, acc + len]);
      else cities[cities.length - 1][1] = acc + len;
    }
    inCity = isCity;
    inBridge = isBridge;
    inTunnel = isTunnel;
    acc += len;
  }
  return { points, bridges, tunnels, cities, length: total, straights: lens, closeDeg };
}

// ------------------------------------------------------------ free roam
//
// A much longer loop for driving with no clock: three flyovers out over the water, three
// tunnels, two mountain passes of hairpins, sweepers, esses and a chicane. It was found by
// searching block orders for a loop that closes and never comes near itself.
export const FREE_SEGMENTS: Seg[] = [
  { k: "S", len: 506 },
  { k: "S", len: 596 },
  { k: "S?" },
  { k: "A", r: 134, deg: 42 },
  { k: "A", r: 138, deg: -63 },
  { k: "A", r: 123, deg: 44 },
  { k: "S", len: 399, city: true },
  { k: "S", len: 703, tunnel: true },
  { k: "A", r: 224, deg: 52 },
  { k: "S", len: 254 },
  { k: "S", len: 727, tunnel: true },
  { k: "A", r: 126, deg: -40 },
  { k: "A", r: 144, deg: 62 },
  { k: "A", r: 143, deg: -48 },
  { k: "S", len: 307 },
  { k: "A", r: 300, deg: 47, bridge: true },
  { k: "S", len: 749, bridge: true },
  { k: "A", r: 300, deg: -47, bridge: true },
  { k: "A", r: 229, deg: 41 },
  { k: "S", len: 244 },
  { k: "A", r: 61, deg: 101 },
  { k: "S", len: 159 },
  { k: "A", r: 77, deg: -131 },
  { k: "S", len: 186 },
  { k: "A", r: 61, deg: 120 },
  { k: "S", len: 101 },
  { k: "A", r: 95, deg: -42 },
  { k: "A", r: 95, deg: 42 },
  { k: "S", len: 275 },
  { k: "A", r: 300, deg: 51, bridge: true },
  { k: "S", len: 760, bridge: true },
  { k: "A", r: 300, deg: -51, bridge: true },
  { k: "S", len: 382 },
  { k: "A", r: 213, deg: 58 },
  { k: "S", len: 379, city: true },
  { k: "S?", city: true },
  { k: "A", r: 300, deg: -51, bridge: true },
  { k: "S", len: 490, bridge: true },
  { k: "A", r: 300, deg: 51, bridge: true },
  { k: "S", len: 476, city: true },
  { k: "A", r: 203, deg: -51 },
  { k: "S", len: 437 },
  { k: "A", r: 70, deg: 114 },
  { k: "S", len: 146 },
  { k: "A", r: 72, deg: -101 },
  { k: "S", len: 160 },
  { k: "A", r: 73, deg: 110 },
  { k: "S", len: 101 },
  { k: "S", len: 746, tunnel: true },
  { k: "CLOSE", r: 170 },
];

export const FREE_ELEVATION: [number, number][] = [[0,0],[0.0259,0],[0.0847,6],[0.1607,28.4],[0.1848,45.1],[0.2304,76.7],[0.2452,66.4],[0.26,56.1],[0.3072,34.3],[0.3289,19.4],[0.352,35.4],[0.4299,40.3],[0.4444,30.3],[0.4854,58.7],[0.5267,30.1],[0.5414,36.5],[0.6227,36.5],[0.6364,27],[0.7003,15.1],[0.7531,44.4],[0.817,44.4],[0.8337,32.8],[0.8692,8.2],[0.9156,40.4],[0.9419,26.8],[0.9805,0],[0.9903,6.8]];
