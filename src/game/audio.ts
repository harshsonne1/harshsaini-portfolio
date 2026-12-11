// Synthesised sound, so there are no audio files to ship. Browsers only allow
// audio after a user gesture, so everything starts from the first key press.
//
//  - Engine: a synthesised cross-plane V8, built the way the real one works. Eight
//    cylinders fire every 90 degrees of the crank, but the banks fire in the order
//    L R L L R L R R, so some exhaust pulses arrive back to back from the same side:
//    that bunching is the lumpy "burble". One two-revolution cycle is drawn as a
//    waveform of eight pulses (a deep thump plus a crack), at three different rev
//    ranges so the tone changes with revs, and looped faster as the engine revs up.
//  - Wall scrape: bright, gritty noise that follows how hard the car is touching
//    a wall. (There is deliberately no tyre screech.)

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let engine: {
  layers: { src: AudioBufferSourceNode; gain: GainNode; design: number }[];
  gain: GainNode;
  filter: BiquadFilterNode;
  rumble: GainNode;
} | null = null;
let rpmNorm = 0.1;
let scrape: { gain: GainNode; filter: BiquadFilterNode } | null = null;
let muted = false;
// overall level of the car sounds: kept low so the music can be heard over the engine
const MASTER = 0.08;
// the engine: on, but kept low so the music stays on top (flip to false to silence it)
const ENGINE_ON = true;
const ENGINE_LEVEL = 0.55;
// mph at which each gear starts
const GEAR_AT = [0, 40, 75, 115, 160, 205];
const DESIGN_RPM = [900, 2600, 5000];

/** One full firing cycle (two turns of the crank) of a cross-plane V8 at the given
 *  revs, as a loopable buffer. */
function v8Cycle(c: AudioContext, rpm: number) {
  const sr = c.sampleRate;
  const len = Math.round((120 / rpm) * sr); // two revolutions
  const buf = c.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  // the banks fire L R L L R L R R: a pulse that follows one from the same bank
  // lands on top of its tail, so it is heavier
  const order = [0, 1, 0, 0, 1, 0, 1, 1];
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let n = 0; n < 8; n++) {
    const same = order[n] === order[(n + 7) % 8];
    const amp = (same ? 1.35 : 0.95) * (0.92 + 0.16 * rnd());
    const t0 = (n / 8) * len;
    const span = Math.min(len, Math.round(0.07 * sr));
    let lowp = 0;
    for (let i = 0; i < span; i++) {
      const t = i / sr;
      const env = Math.exp(-t / 0.016);
      const crack = Math.exp(-t / 0.004);
      // a deep thump with the body of the exhaust ringing above it, plus a short crack
      const thump =
        Math.sin(2 * Math.PI * 78 * t) +
        0.6 * Math.sin(2 * Math.PI * 156 * t + 0.6) +
        0.3 * Math.sin(2 * Math.PI * 247 * t + 1.1);
      lowp += (rnd() * 2 - 1 - lowp) * 0.35;
      const v = amp * (env * thump + crack * lowp * 0.7);
      d[(Math.floor(t0) + i) % len] += v; // wraps round, so the loop has no seam
    }
  }
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
  for (let i = 0; i < len; i++) d[i] = Math.tanh((d[i] / (peak || 1)) * 1.8) * 0.9;
  return buf;
}

function noiseBuffer(c: AudioContext) {
  const len = c.sampleRate * 2;
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function noiseSource(c: AudioContext) {
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  src.loop = true;
  src.start();
  return src;
}

export function startAudio() {
  if (typeof window === "undefined") return;
  if (ctx) {
    void ctx.resume();
    return;
  }
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : MASTER;
  master.connect(ctx.destination);

  // ---- wall scrape
  const scrapeFilter = ctx.createBiquadFilter();
  scrapeFilter.type = "bandpass";
  scrapeFilter.frequency.value = 3200;
  scrapeFilter.Q.value = 0.9;
  const scrapeGain = ctx.createGain();
  scrapeGain.gain.value = 0;
  noiseSource(ctx).connect(scrapeFilter).connect(scrapeGain).connect(master);
  scrape = { gain: scrapeGain, filter: scrapeFilter };

  // ---- engine: a V8 built from looped firing cycles
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 900;
  lp.Q.value = 0.8;
  const eg = ctx.createGain();
  eg.gain.value = 0;
  lp.connect(eg).connect(master);
  const layers = DESIGN_RPM.map((design) => {
    const src = ctx!.createBufferSource();
    src.buffer = v8Cycle(ctx!, design);
    src.loop = true;
    const gain = ctx!.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(lp);
    src.start();
    return { src, gain, design };
  });
  // a low rumble of exhaust noise under it
  const rumbleFilter = ctx.createBiquadFilter();
  rumbleFilter.type = "lowpass";
  rumbleFilter.frequency.value = 200;
  const rumble = ctx.createGain();
  rumble.gain.value = 0;
  noiseSource(ctx).connect(rumbleFilter).connect(rumble).connect(master);
  engine = { layers, gain: eg, filter: lp, rumble };
}

export function setMuted(m: boolean) {
  muted = m;
  if (master && ctx) master.gain.setTargetAtTime(m ? 0 : MASTER, ctx.currentTime, 0.05);
}
export const isMuted = () => muted;

const finite = (v: number, fallback = 0) => (Number.isFinite(v) ? v : fallback);

/**
 * Call every frame.
 * @param speed01 0..1 of top speed
 * @param throttle 0 or 1
 * @param speed metres per second
 * @param hit 0..1, how hard the car is touching a wall
 */
export function updateAudio(speed01: number, throttle: number, speed: number, hit = 0, revs?: number) {
  if (!ctx) return;
  const t = ctx.currentTime;
  speed01 = finite(speed01);
  speed = finite(speed);
  hit = finite(hit);
  if (scrape) {
    scrape.gain.gain.setTargetAtTime(hit * 0.28, t, 0.03);
    scrape.filter.frequency.setTargetAtTime(2600 + speed01 * 1800 + Math.sin(t * 41) * 300, t, 0.03);
  }
  if (engine) {
    // the gearbox: revs rise through each gear and fall back at the shift
    const mph = speed * 2.237;
    let g = 0;
    for (let i = 0; i < GEAR_AT.length; i++) if (mph >= GEAR_AT[i]) g = i;
    const lo = GEAR_AT[g];
    const hi = g + 1 < GEAR_AT.length ? GEAR_AT[g + 1] : 260;
    const frac = Math.min(1, Math.max(0, (mph - lo) / (hi - lo)));
    // the revs come from the car's own gearbox when it gives them: they rise through each gear
    // and drop at every shift
    const target = revs !== undefined ? Math.min(1, Math.max(0, (finite(revs) - 0.14) / 0.86)) * 0.9 + 0.1 : Math.max(0.1 + 0.8 * Math.pow(frac, 0.85), throttle * 0.3);
    rpmNorm += (target - rpmNorm) * (revs !== undefined ? 0.5 : target > rpmNorm ? 0.2 : 0.1);
    const rpm = 800 + 5900 * rpmNorm;
    // each layer is the engine at its own design revs; play the nearest ones, a little
    // faster or slower, and fade between them as the revs change
    let sum = 0;
    const w = engine.layers.map((l) => {
      const d = Math.abs(Math.log(rpm / l.design));
      const v = Math.max(0, 1 - d / 0.75);
      sum += v;
      return v;
    });
    engine.layers.forEach((l, i) => {
      l.src.playbackRate.setTargetAtTime(rpm / l.design, t, 0.03);
      l.gain.gain.setTargetAtTime(sum > 0 ? Math.sqrt(w[i] / sum) : 0, t, 0.05);
    });
    engine.filter.frequency.setTargetAtTime(520 + rpmNorm * 2600 + throttle * 1400, t, 0.06);
    // the engine is loud on the throttle and quieter, but still there, when lifting
    engine.gain.gain.setTargetAtTime(ENGINE_ON ? (0.16 + throttle * 0.2 + rpmNorm * 0.1) * ENGINE_LEVEL : 0, t, 0.08);
    engine.rumble.gain.setTargetAtTime(ENGINE_ON ? (0.03 + throttle * 0.05 + rpmNorm * 0.04) * ENGINE_LEVEL : 0, t, 0.1);
  }
}

/** The car makes no sound at all (the main menu): engine, rumble and wall scrape are all off. */
export function silenceCar() {
  if (!ctx) return;
  const t = ctx.currentTime;
  if (engine) {
    engine.gain.gain.setTargetAtTime(0, t, 0.05);
    engine.rumble.gain.setTargetAtTime(0, t, 0.05);
  }
  if (scrape) scrape.gain.gain.setTargetAtTime(0, t, 0.05);
}

export function stopAudio() {
  if (ctx) void ctx.close();
  ctx = null;
  master = null;
  scrape = null;
  engine = null;
}
