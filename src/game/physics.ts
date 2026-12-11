import { BANK_MAX, ROAD_HALF_WIDTH, type Track } from "./track";
import type { Controls } from "./input";

// Handling, steered relative to the road.
//
// The car lives in the road's own frame: distance along it (s) and sideways
// offset from its centre line (x). That is what keeps it smooth. The car's path
// always runs along the road, so it can never turn broadside to it or point the
// wrong way, and the camera and the bends never fight the car.
//
//  - STEERING sets how fast the car moves across the road. The wheel builds up
//    smoothly (a tap is a nudge, a hold is full lock) and the sideways speed
//    follows it with a little weight, like a car with grip.
//  - BENDS push the car towards the outside, in proportion to the bend's
//    curvature and speed squared. A gentle bend barely moves you; a hard one at
//    speed needs steering, lifting off, braking or a slide to get round.
//  - LIFTING OFF plants the car: more steering authority and less push, so you can
//    place it precisely. Gas is forward drive only.
//  - A SLIDE is a bounded nose angle laid over that path (a damped spring), and it
//    makes the bend push less, so you carry speed round it. You start one with
//    the arrow keys and pedals only: lift off while steering, or brake into a
//    turn. You hold it by steering into it (harder = wider), gas keeps it wide,
//    braking pulls it in, and easing off the wheel or counter-steering ends it.
//  - The kerbs are walls.

export interface CarState {
  s: number; // metres along the track
  x: number; // metres right of the centre line
  vx: number; // sideways speed relative to the road, m/s (+ = rightwards), steering plus bend push
  lv: number; // sideways speed from steering alone, m/s
  v: number; // speed, m/s
  steer: number; // -1..1 analog steering, builds the longer a key is held
  thr: number; // 0..1 throttle, builds the longer the key is held
  brk: number; // 0..1 brake pedal, smoothed
  r: number; // unused by this model, kept so older tools still compile
  yaw: number; // the nose's angle relative to the road, radians (+ = pointing right)
  vel: number; // direction of travel relative to the road, radians
  slip: number; // nose angle past the direction of travel, radians
  slipV: number; // how fast that angle is changing
  drift: number; // 0..1, how far into a slide the car is
  driftDir: number; // -1 / +1: the side the nose is swung towards
  holdT: number; // unused by this model
  hit: number; // 0..1, how hard the car is hitting or scraping a wall (shake, sound, sparks)
  bump: number; // counts wall impacts, for one-shot effects
  wallSide: number; // -1 / +1: which wall was last touched
  steerHold: number; // seconds the same steering key has been held
  back: number; // seconds left of easing back toward the middle after a wall touch
  charge: number; // 0..1 slide boost charge
  boost: number; // seconds of boost left
  delta: number; // front wheel angle for the wheels on screen, radians (+ = right)
  lat: number; // lateral acceleration felt, m/s^2 (+ = turning right)
  offRoad: boolean; // kept for the HUD and effects
  gear: number; // 0..5: the gear the engine is in
  rpm: number; // 0..1: engine revs, from idle to the limiter
  shiftT: number; // seconds left of the pause in drive while a gear changes
  dist: number; // total distance driven this run, metres
}

export const MAX_SPEED = 111.76; // m/s: exactly 250 mph, the most the dial can ever show
export const BOOST_SPEED = 1.06; // top speed multiplier while boosting

// ---- engine and brakes
// Acceleration follows the reference: speed rushes towards a ceiling, fast at
// first and easing off smoothly, v(t) = Vceil x (1 - e^(-t / TAU)). That is 0-100
// mph in about 1.3 s, 200 mph at about 4 s, and the last few mph slowly.
const V_CEIL = 130; // m/s, the ceiling the pull heads for; drag settles it at 250 mph
const TAU = 5.4; // seconds: calmer than the reference, which felt too fast; 100 mph in ~2.4 s, 200 mph in ~7 s
const THR_RISE = 3.5; // the throttle builds at this rate while the key is held, per second
const THR_FALL = 5; // and drops this fast when you let go
const BRAKE = 26;
const DRAG = 0.00012;
const ROLLING = 1.0;
const CHARGE_RATE = 0.5; // boost charge per second of sliding

// ---- the gearbox
// Six gears. Revs follow the road speed through whichever gear is engaged, the engine pulls hardest
// in the middle of its range, and at the limit the box shifts up: for a moment there is no drive,
// then the revs drop and it pulls again. Lifting off lets it drop back down the gears.
const MPH = 0.44704;
const GEAR_TOP = [50, 88, 128, 170, 212, 255].map((m) => m * MPH); // speed at the rev limit in each gear, m/s
const GEAR_PULL = [1.2, 1.1, 1.02, 0.96, 0.92, 0.9]; // the lower gears have more punch
const UPSHIFT_AT = 0.965; // revs (0..1) at which it changes up
const DOWNSHIFT_AT = 0.4; // and at which it changes down
const SHIFT_TIME = 0.17; // seconds with no drive during an upshift
const IDLE = 0.14;
/** The engine's pull at these revs: weak at idle, strongest around two thirds, easing off to the limiter. */
const torque = (r: number) => 0.8 + 0.4 * Math.max(0, 1 - ((r - 0.65) / 0.55) ** 2);

// ---- steering across the road
// Sideways speed at full lock falls with speed: lively at town speeds, calm at 200
// mph, where a lane change should take a couple of seconds, not a blink. It is
// also why a hard bend at speed needs a lift, a brake or a slide: steering alone
// cannot cancel its push.
const LV_BASE = 13; // m/s, crawling: how quickly an ordinary turn moves the car across the road
const LV_FALL = 95; // m/s: by this speed the sideways speed has halved
// while sliding, the sideways speed is the older, calmer curve, so the drift handles exactly as
// it did; only the ordinary gripping turn got the more responsive one
const LV_BASE_SLIDE = 9.5;
const LV_FALL_SLIDE = 65;
const lvMax = (v: number, d = 0) =>
  (1 - d) * (LV_BASE / (1 + Math.pow(v / LV_FALL, 1.3))) + d * (LV_BASE_SLIDE / (1 + Math.pow(v / LV_FALL_SLIDE, 1.3)));
const LV_RATE = 7; // how quickly sideways speed follows the wheel, per second, with grip
const CORNER_DRAG = 1.1; // m/s^2 of drag per m/s of sideways speed from steering
const LV_RATE_SLIDE = 1.6; // ...and in a slide, where the car carries more
const PUSH = 0.2; // sideways speed a bend pushes you out by, per (curvature x speed squared)

// ---- the slide
const SLIDE_SPEED = 18; // slowest speed a slide can be asked for, m/s (about 33 mph)
const POWER_SLIDE_SPEED = 44; // gas on and the wheel hard over starts a slide above this, m/s (about 58 mph)
const SLIP_MAX = 0.62; // the nose never gets more than this far off the direction of travel, rad
const SLIP_K = 40; // spring that swings the nose to the angle you ask for
const SLIP_C = 8.9; // and its damping: a little under critical (0.7 of 2 x sqrt(K)), so the nose kicks out and settles with a hint of overshoot

// ---- keyboard steering
const STEER_RAMP = 3.2; // steering builds at this rate while a key is held, per second (full lock in about a third of a second)
const STEER_COUNTER = 3.8; // reversing direction is quicker
const STEER_RETURN = 3.2; // and so is letting go

// ---- heading: the car points where you point it
// In a grip turn the car has a heading of its own, relative to the road. Steering turns that
// heading, the car moves the way it points, and the road's bends turn the road away from it.
// So nothing keeps the car on the road: let go of the wheel in a bend and it carries straight on
// into the wall; at speed you have to steer into every bend, and lift for the tight ones.
const GRIP_AY = 27; // m/s^2 of sideways grip: the most a bend can ask of the car before it needs a lift (about 2.7 g)
const STEER_GEO = 0.155; // yaw rate per m/s at full lock, from the steering geometry (low speeds)
const ALIGN = 1.8; // per second: the nose drifts back toward the road's direction a little by itself
const HEAD_MAX = 0.6; // radians: the most the car can point away from the road
/** The most the car can turn per second at this speed: geometry at low speed, grip at high speed. */
export const yawMax = (v: number, lift = 0) => Math.min(STEER_GEO * v, (GRIP_AY * (1 + 0.2 * lift)) / Math.max(v, 8));

const CAR_HALF_WIDTH = 1.0;
/** Depth of the kerb blocks that line the road. */
export const CURB_W = 1.0;
/** The outer face of the kerb; everything scenic is placed beyond it. */
export const WALL_AT = ROAD_HALF_WIDTH + CURB_W;
/** The car's side meets the inner face of the kerb here. */
export const WALL_LIMIT = ROAD_HALF_WIDTH - CAR_HALF_WIDTH + 0.05;

export function makeCar(startS = 0): CarState {
  return {
    s: startS,
    x: 0,
    vx: 0,
    lv: 0,
    v: 0,
    steer: 0,
    thr: 0,
    brk: 0,
    r: 0,
    yaw: 0,
    vel: 0,
    slip: 0,
    slipV: 0,
    drift: 0,
    driftDir: 0,
    holdT: 0,
    hit: 0,
    bump: 0,
    wallSide: 1,
    back: 0,
    steerHold: 0,
    charge: 0,
    boost: 0,
    delta: 0,
    lat: 0,
    offRoad: false,
    gear: 0,
    rpm: 0.14,
    shiftT: 0,
    dist: 0,
  };
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const sstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export function stepCar(
  car: CarState,
  input: Controls,
  track: Track,
  dt: number,
  canDrive: boolean,
) {
  // ---- pedals: the throttle builds the longer the key is held, the brake eases on
  car.thr = canDrive && input.up ? Math.min(1, car.thr + THR_RISE * dt) : Math.max(0, car.thr - THR_FALL * dt);
  const throttle = car.thr;
  const braking = canDrive && input.down;
  car.brk += ((braking ? 1 : 0) - car.brk) * (1 - Math.exp(-14 * dt));
  const lift = clamp((1 - throttle) * (1 - car.brk), 0, 1); // 1 = fully off the gas

  // ---- steering input: builds while a key is held, so a tap nudges and a hold is full lock
  const key = canDrive ? (input.right ? 1 : 0) - (input.left ? 1 : 0) : 0;
  const axis = canDrive && input.axis !== undefined ? clamp(input.axis, -1, 1) : null;
  // a held key builds up to nearly full lock quickly, and only reaches full lock if it is held
  // on for another second or so: so an ordinary turn never goes hard over by accident
  car.steerHold = key !== 0 && key === Math.sign(car.steerHold || key) ? Math.abs(car.steerHold) + dt : 0;
  if (key !== 0) car.steerHold = Math.abs(car.steerHold) * key;
  const hold = clamp((Math.abs(car.steerHold) - 0.6) / 1.0, 0, 1);
  const target = axis !== null ? axis : key * (0.88 + 0.12 * hold);
  const held = axis !== null ? Math.abs(axis) > 0.05 : key !== 0;
  const sp = clamp(car.v / MAX_SPEED, 0, 1);
  let rate = STEER_RETURN;
  if (held) {
    const opposing = car.steer * target < 0;
    rate = opposing ? STEER_COUNTER : STEER_RAMP * (1 - 0.25 * sp);
    if (axis !== null) rate = 14;
  }
  car.steer += clamp(target - car.steer, -rate * dt, rate * dt);
  const steerAbs = Math.abs(car.steer);

  // ---- the slide: asked for with the pedals and the wheel, held with the wheel
  // Only two things ask for one, so a plain turn with the gas on always grips.
  // A hard turn held at speed also breaks the tail away, with the gas on.
  // (a plain turn, even with the key held down, grips: the tail only breaks away when the wheel
  // is held right over for a good half second, at real speed)
  const hard = steerAbs > 0.96 && car.v > POWER_SLIDE_SPEED;
  car.holdT = hard ? Math.min(0.7, car.holdT + dt) : Math.max(0, car.holdT - 3 * dt);
  const asked = Math.max(
    lift * sstep(0.4, 0.65, steerAbs), // off the gas, on the wheel
    car.brk * sstep(0.3, 0.5, steerAbs), // braking into the turn
    (car.holdT / 0.7) * sstep(POWER_SLIDE_SPEED - 4, POWER_SLIDE_SPEED + 4, car.v), // gas on, wheel hard over
  );
  // the slide's side is set as it starts, from the way the wheel is turned
  if (car.drift < 0.12 && steerAbs > 0.15) car.driftDir = Math.sign(car.steer);
  const into = car.driftDir ? clamp(car.steer * car.driftDir, 0, 1) : 0; // wheel turned into the slide
  const against = car.driftDir ? clamp(-car.steer * car.driftDir, 0, 1) : 0; // counter-steering
  // once going, a slide lasts while you keep steering into it
  const holding = car.drift > 0.3 ? sstep(0.12, 0.3, into) : 0;
  const speedOk = sstep(SLIDE_SPEED - 3, SLIDE_SPEED + 2, car.v);
  const slideTarget = Math.max(asked, holding) * speedOk * (1 - sstep(0.15, 0.5, against));
  const wasSliding = car.drift > 0.5;
  const prevDrift = car.drift;
  const slideRate = slideTarget > car.drift ? 6 : against > 0.3 ? 5 : 2.2; // closes fast if you counter-steer
  car.drift += (slideTarget - car.drift) * (1 - Math.exp(-slideRate * dt));
  const d = car.drift;
  // the moment a slide breaks away the tail kicks out: a quick shove on the nose angle
  if (prevDrift < 0.3 && d >= 0.3) car.slipV += car.driftDir * 0.8 * Math.min(1, car.v / 25);

  const boosting = car.boost > 0;
  if (boosting) car.boost = Math.max(0, car.boost - dt);

  // ---- across the road
  const kRoad = track.curvatureAt(car.s); // + = bend to the left, so the road turns away to the left
  const bankRelief = 1 - 0.25 * Math.min(1, Math.abs(track.bankAt(car.s)) / BANK_MAX);
  const wheel = Math.sign(car.steer) * Math.pow(steerAbs, 1.2 + 0.5 * d); // a key press responds straight away; in a slide, the finer old feel

  // The grip model: steering turns the car's own heading, the car moves the way it points.
  // Turning left (steer < 0) swings the heading left; the road bending left swings the road
  // away from the heading, so relative to the road the heading goes the other way.
  const turn = wheel * yawMax(car.v, lift) * Math.min(1, car.v / 8) * bankRelief; // rad/s, + = to the right
  const headRate = turn + kRoad * car.v - ALIGN * car.vel * Math.min(1, car.v / 30);
  const gripVel = clamp(car.vel + headRate * dt, -HEAD_MAX, HEAD_MAX);
  const gripVx = car.v * Math.sin(gripVel);

  // The slide keeps its own calmer model (sideways speed from the wheel, plus the bend's push),
  // exactly as it was, and the two are blended by how far into the slide the car is.
  const pushGrip = (1 - 0.55 * d) * (1 - 0.25 * lift * (1 - d)) * bankRelief;
  const push = kRoad * car.v * car.v * PUSH * pushGrip;
  const authority = Math.min(1, car.v / 10) * (1 + 0.25 * lift) * (1 + 0.3 * d); // no sideways crawling when nearly stopped
  const lvTarget = wheel * lvMax(car.v, d) * authority;
  const lvRate = LV_RATE + (LV_RATE_SLIDE - LV_RATE) * d;
  if (d < 0.02) car.lv = car.vx; // not sliding: the slide model starts from the car's real sideways speed
  car.lv += (lvTarget - car.lv) * (1 - Math.exp(-lvRate * dt));
  const slideVx = car.lv + push;

  car.vx = (1 - d) * gripVx + d * slideVx;
  // while sliding the heading follows the slide's own direction of travel, and back out of it smoothly
  const travel = clamp(Math.atan2(slideVx, Math.max(car.v, 5)), -HEAD_MAX, HEAD_MAX);
  car.vel = gripVel + (travel - gripVel) * Math.min(1, 8 * d * dt);
  // after touching a wall the car is eased back toward the middle of the road, so it
  // does not stay stuck to the side (it fades with the hit)
  if (car.back > 0) {
    car.vx -= car.wallSide * 5 * Math.min(1, car.back / 0.5);
    car.back = Math.max(0, car.back - dt);
  }

  // ---- the nose: an angle past the direction of travel, set by how you steer and drive
  const slipSize = Math.max(
    0,
    0.16 + 0.38 * into + 0.1 * throttle - 0.06 * lift - 0.15 * car.brk, // steer in = wider, gas = wider, brake = tighter
  );
  const slipTarget = car.driftDir * d * slipSize * Math.min(1, car.v / 20);
  car.slipV += (SLIP_K * (slipTarget - car.slip) - SLIP_C * car.slipV) * dt;
  car.slip = clamp(car.slip + car.slipV * dt, -SLIP_MAX, SLIP_MAX);
  car.yaw = clamp(car.vel, -0.4, 0.4) + car.slip;

  // ---- gearbox
  car.shiftT = Math.max(0, car.shiftT - dt);
  let revsFromSpeed = IDLE + (1 - IDLE) * (car.v / GEAR_TOP[car.gear]);
  if (car.shiftT <= 0 && revsFromSpeed >= UPSHIFT_AT && car.gear < GEAR_TOP.length - 1) {
    car.gear++;
    car.shiftT = SHIFT_TIME;
  } else if (car.gear > 0 && revsFromSpeed < DOWNSHIFT_AT) {
    car.gear--;
  }
  revsFromSpeed = IDLE + (1 - IDLE) * Math.min(1.05, car.v / GEAR_TOP[car.gear]);
  // off the line the clutch slips, so the revs jump up on the throttle before the car has moved
  const launch = throttle * 0.55 * (1 - clamp(car.v / 9, 0, 1));
  const revsTarget = Math.max(revsFromSpeed, IDLE + launch, IDLE + 0.32 * throttle * (car.shiftT > 0 ? 0 : 1));
  car.rpm += (revsTarget - car.rpm) * (1 - Math.exp(-(revsTarget > car.rpm ? 14 : 5) * dt));
  const drive = car.shiftT > 0 ? 0.06 : torque(car.rpm) * GEAR_PULL[car.gear]; // no drive while the gear changes

  // ---- speed
  const cap = MAX_SPEED * (boosting ? BOOST_SPEED : 1);
  let a = (throttle * drive * Math.max(0, V_CEIL * (cap / MAX_SPEED) - car.v)) / TAU;
  if (boosting) a += 22 * Math.min(1, car.boost / 0.5); // the slide boost is a real shove forward
  a -= BRAKE * car.brk * (1 - 0.3 * d); // braking in a slide is gentler
  // engine braking: off the throttle the car slows, more the faster it goes, so a
  // sharp bend means lifting early
  // Letting go of the gas brings the car down as fast as the gas brings it up: about 12 m/s^2
  // even at a crawl, rising with speed, so 200 mph is gone in about 5 s and the car is at a
  // standstill soon after, where it used to coast for ages.
  const gearPull = 12 + 0.12 * car.v;
  a -= (1 - throttle) * gearPull * (1 - 0.5 * d);
  a -= ROLLING * Math.sign(car.v) + DRAG * car.v * Math.abs(car.v);
  // Speed is relative to what you are doing with the car. Going sideways costs
  // real speed, so a slide, or any hard steering, knocks it back, and then the
  // car has to build it up again. 250 mph is only there on a clear straight.
  a -= (9 + 22 * d) * Math.abs(Math.sin(car.slip)) * Math.min(1, car.v / 20); // a slide scrubs speed off
  a -= 4 * Math.abs(turn) * Math.min(1, car.v / 20) * (1 - d); // the harder the wheel is turned, the more speed it costs
  a -= CORNER_DRAG * Math.abs(car.vx) * Math.min(1, car.v / 40); // and so does moving across the road
  a -= 9.8 * 0.9 * track.slopeAt(car.s); // climbs sap speed, descents give it back
  // 250 mph is a hard ceiling: boosts and downhill runs can not take the car past it
  car.v = clamp(car.v + a * dt, 0, MAX_SPEED);

  // ---- move along and across the road
  const forward = car.v * Math.cos(car.vel);
  car.x += car.vx * dt;
  car.s += forward * dt;
  car.dist += forward * dt;
  if (car.s >= track.length) car.s -= track.length;
  if (car.s < 0) car.s += track.length;

  // ---- the kerbs are walls
  const side = car.x >= 0 ? 1 : -1;
  const limit = track.limitAt(car.s, side);
  car.hit *= Math.exp(-4 * dt);
  if (Math.abs(car.x) >= limit) {
    // A wall just stops you going further out, slows the car and throws sparks:
    // how much it slows you depends on how hard you were pushing into it.
    car.x = side * limit;
    car.wallSide = side;
    car.back = 1.1;
    const into2 = Math.max(0, car.vx * side); // speed into the wall, m/s
    const press = clamp(into2 / 6, 0, 1);
    // The first touch is an impact: the car loses speed in proportion to how hard it was going
    // into the wall (its sideways speed, so a graze costs little and a hard hit costs a great
    // deal), its nose is knocked off, and it bounces back from the wall.
    if (into2 > 1.2 && car.hit < 0.2) {
      const loss = clamp(0.02 * into2 + 0.0025 * into2 * into2, 0, 0.5);
      car.v *= 1 - loss;
      car.slipV += -side * Math.min(5, 0.35 * into2); // the nose is thrown back out by the hit
      car.vel = -side * Math.max(-car.vel * side * 0.45, 0.05 + 0.012 * into2); // and bounces off the wall
      car.lv = -side * Math.max(-car.lv * side * 0.45, 1.6 + 0.5 * into2);
      car.bump++;
    } else {
      car.lv = -side * Math.max(-car.lv * side, 1.6 + 1.4 * press);
      car.vel = -side * Math.max(-car.vel * side, 0.03 + 0.03 * press); // and the nose is turned back in along the wall
    }
    // scraping along the wall keeps dragging the speed down, more the harder it is pressed in
    car.v = Math.max(0, car.v - (4 + 14 * press) * dt);
    car.drift *= 1 - 3 * dt; // a slide does not survive leaning on a wall
    car.charge = 0;
    car.hit = Math.max(car.hit, clamp(0.3 + into2 / 12, 0.3, 1)); // drives the sparks
  }
  car.offRoad = false;

  // ---- slide boost: charged while sliding, fired when the slide ends
  if (car.drift > 0.6) car.charge = Math.min(1, car.charge + CHARGE_RATE * dt);
  if (wasSliding && car.drift <= 0.5 && car.charge > 0.3) {
    car.boost = 0.6 + 1.5 * car.charge;
    car.charge = 0;
  } else if (car.drift < 0.2) {
    car.charge = Math.max(0, car.charge - 0.6 * dt);
  }

  // ---- what the rest of the game reads
  car.lat = clamp(car.vx * 2.2, -34, 34);
  // front wheels follow the steering, and counter-steer once the nose swings out
  car.delta = wheel * 0.12 - 0.9 * car.slip;
}

export const toMph = (v: number) => Math.min(250, Math.round(v * 2.23694));

/** Dev-only driver used by the ?demo flag and the headless tests, and the car that cruises on the
 *  menu: it steers the car along a line near the middle, and slows for bends. */
export function autopilot(car: CarState, track: Track): Controls {
  let kmax = 0;
  for (let d = 10; d <= Math.max(140, car.v * 2.6); d += 10) kmax = Math.max(kmax, Math.abs(track.curvatureAt(car.s + d)));
  // the fastest the car can take the tightest bend ahead, using about 70% of its grip
  const vTarget = clamp(Math.sqrt((0.7 * GRIP_AY) / Math.max(kmax, 1e-5)), 18, MAX_SPEED);
  // steer so the heading follows the bend and the car comes back to the middle of the road
  const kAhead = track.curvatureAt(car.s + 3 + car.v * 0.08);
  const velWant = clamp(-0.07 * car.x, -0.2, 0.2); // aim a little toward the middle
  const turnWant = 4 * (velWant - car.vel) - kAhead * car.v + ALIGN * car.vel; // rad/s the heading must turn
  const f = turnWant / Math.max(0.05, yawMax(car.v, 0) * Math.min(1, car.v / 8));
  const axis = clamp(Math.sign(f) * Math.pow(Math.abs(f), 1 / 1.2), -1, 1);
  return { up: car.v < vTarget, down: car.v > vTarget * 1.1, left: false, right: false, axis };
}
