"use client";

import "./shaderGuard"; // must come first: patches three's shader chunks before any material compiles
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { PerformanceMonitor, Preload, useProgress } from "@react-three/drei";
import { DriveLoading } from "./DriveLoading";
import {
  Bloom,
  ChromaticAberration,
  EffectComposer,
  HueSaturation,
  Noise,
  Vignette,
} from "@react-three/postprocessing";
import * as THREE from "three";
import { buildTrack, makeSample, type Track } from "./track";
import { FREE_ELEVATION, FREE_SEGMENTS } from "./layout";
import { PALETTE, SUN_DIR, liveSun } from "./palette";
import { cityLook, menuLook, mood, smoothstep } from "./mood";
import { IS_MOBILE } from "./mobile";
import { TouchControls } from "./TouchControls";
import { Car } from "./Car";
import { GANTRY_S, MENU_S, Scenery } from "./scenery";
import { MAX_SPEED, autopilot, makeCar, stepCar, toMph, type CarState } from "./physics";
import { useControls, type Controls } from "./input";
import { hudFont } from "./hudFont";
import { ScheduleCTA } from "@/components/ScheduleCTA";
import { site } from "@/content/site";
import { MusicPlayer } from "./MusicPlayer";
import { carFx } from "./carFx";
import { RadialBlurEffect } from "./radialBlur";
import { Skids, Smoke, Sparks } from "./effects";
import { isMuted, setMuted, silenceCar, startAudio, stopAudio, updateAudio } from "./audio";

// ?preview: the bare menu scene (the cruising car, the sun, the palms) with no text, buttons or
// music, for showing inside a tile on the portfolio home page
const PREVIEW = typeof window !== "undefined" && /[?&]preview\b/.test(window.location.search);
// dev only: ?fin=METRES ends the race after that distance, to try the finish screen
const FIN_DEV =
  typeof window !== "undefined" ? Number(/[?&]fin=(\d+)/.exec(window.location.search)?.[1] ?? 0) : 0;
const COUNTDOWN = 3; // seconds
type Mode = "race" | "free";
type Phase = "title" | "countdown" | "racing" | "free" | "finished";
const START_GAP = 7; // the car starts this far behind the line
const START_S =
  (process.env.NODE_ENV !== "production" && typeof window !== "undefined"
    ? Number(/[?&]at=(\d+)/.exec(window.location.search)?.[1] ?? NaN)
    : NaN) || GANTRY_S - START_GAP; // dev only: ?at=METRES starts further round the lap
const UP = new THREE.Vector3(0, 1, 0);

// dev-only autopilot (?demo) so the scene can be screenshotted mid-lap
const DEMO =
  process.env.NODE_ENV !== "production" &&
  typeof window !== "undefined" &&
  window.location.search.includes("demo");

const HOLD =
  process.env.NODE_ENV !== "production" && typeof window !== "undefined"
    ? (/hold=(left|right)/.exec(window.location.search)?.[1] as "left" | "right" | undefined)
    : undefined;
const HOLD_AT =
  typeof window !== "undefined" ? Number(/holdat=([\d.]+)/.exec(window.location.search)?.[1] ?? 0) : 0;
const ORBIT =
  process.env.NODE_ENV !== "production" &&
  typeof window !== "undefined" &&
  window.location.search.includes("orbit");

interface Hud {
  speed: HTMLElement | SVGElement | null;
  time: HTMLElement | null;
  banner: HTMLElement | null;
  needle: SVGGElement | null;
  gear: SVGTextElement | null;
  charge: HTMLElement | null;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

function World({
  track,
  controls,
  hud,
  onReady,
  mode,
  boot,
  menu,
  msaa,
  onFinish,
}: {
  track: Track;
  controls: React.MutableRefObject<Controls>;
  hud: React.MutableRefObject<Hud>;
  onReady: (reset: () => void) => void;
  mode: Mode;
  boot: Phase;
  menu: boolean;
  msaa: number;
  onFinish: (time: number) => void;
}) {
  const carRef = useRef<THREE.Group>(null);
  const sunBlend = useRef(1); // 1 = the menu's sun, 0 = the race's
  const car = useRef<CarState>(makeCar(START_S));
  const sample = useMemo(makeSample, []);
  const ahead = useMemo(makeSample, []);
  const behind = useMemo(makeSample, []);
  const clock = useRef({
    t: 0,
    race: 0,
    phase: boot as Phase,
  });

  // camera + body-motion state, all smoothed so nothing snaps
  const fx = useRef({
    init: false,
    dir: new THREE.Vector3(),
    pos: new THREE.Vector3(),
    prevV: 0,
    accel: 0,
    pitch: 0,
    pitchV: 0,
    roll: 0,
    rollV: 0,
    heave: 0,
    heaveV: 0,
    bump: 0,
    camRoll: 0,
    camX: 0,
    dc: 0,
    follow: 0.6,
    kick: 0,
    intro: 0,
    cut: false,
    sunAz: 0,
    frames: 0,
    fin: 0,
    sunInit: false,
    tPos: new THREE.Vector3(),
    tLook: new THREE.Vector3(),
    prevDrift: 0,
    fov: 55,
    pull: 0,
  });

  const lights = useRef<{
    ambient: THREE.AmbientLight | null;
    hemi: THREE.HemisphereLight | null;
    sun: THREE.DirectionalLight | null;
    fog: THREE.Fog | null;
  }>({ ambient: null, hemi: null, sun: null, fog: null });

  const caOffset = useMemo(() => new THREE.Vector2(0, 0), []);
  const radialBlur = useMemo(() => new RadialBlurEffect(), []);
  const cols = useMemo(
    () => ({
      fogA: new THREE.Color(PALETTE.fog),
      fogB: new THREE.Color("#5a2a7c"),
      ambA: new THREE.Color("#a266d6"),
      ambB: new THREE.Color("#6a3aa8"),
      sunA: new THREE.Color("#ff8a50"),
      sunB: new THREE.Color("#b04a98"),
    }),
    [],
  );
  const tmp = useMemo(
    () => ({
      pos: new THREE.Vector3(),
      fwd: new THREE.Vector3(),
      look: new THREE.Vector3(),
      want: new THREE.Vector3(),
      right: new THREE.Vector3(),
      view: new THREE.Vector3(),
      travel: new THREE.Vector3(),
      intro: new THREE.Vector3(),
      introLook: new THREE.Vector3(),
    }),
    [],
  );

  // When this world is thrown away (the other map is chosen), hand its GPU memory back: the
  // geometries, materials and textures of the old map would otherwise stay on the card.
  const sceneRef = useThree((s) => s.scene);
  useEffect(() => {
    return () => {
      sceneRef.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mt of mats) {
          for (const v of Object.values(mt as unknown as Record<string, unknown>)) if (v instanceof THREE.Texture) v.dispose();
          mt.dispose();
        }
      });
    };
  }, [sceneRef]);

  useEffect(() => {
    const fresh = (phase: Phase) => {
      car.current = makeCar(START_S);
      clock.current = { t: 0, race: 0, phase };
      fx.current.init = false;
      fx.current.cut = true; // a hard cut to the new view, not a glide across the map
      carFx.reset++;
      fx.current.prevV = 0;
      fx.current.accel = 0;
    };
    // the Start button: the car goes back to the line and the countdown begins
    const begin = () => fresh("countdown");
    // the Free roam button: straight out onto the road, no clock
    const free = () => fresh("free");
    // Esc: back to the title screen, with the car cruising
    const toTitle = () => fresh("title");
    window.addEventListener("hushdrive:start", begin);
    window.addEventListener("hushdrive:free", free);
    window.addEventListener("hushdrive:title", toTitle);
    return () => {
      window.removeEventListener("hushdrive:start", begin);
      window.removeEventListener("hushdrive:free", free);
      window.removeEventListener("hushdrive:title", toTitle);
    };
  }, [clock]);

  useEffect(() => {
    onReady(() => {
      car.current = makeCar(START_S);
      clock.current = { t: 0, race: 0, phase: mode === "free" ? "free" : "countdown" };
      fx.current.init = false;
      carFx.reset++;
      fx.current.prevV = 0;
      fx.current.accel = 0;
    });
  }, [onReady, mode]);

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 1 / 30);
    const c = car.current;
    const k = clock.current;
    const f = fx.current;
    // a preview tells the page around it when its first frames are up, so the tile can fade it in
    if (PREVIEW && ++f.frames === 40) window.parent?.postMessage({ hushdrive: "ready" }, window.location.origin);
    if (k.phase !== "title") k.t += dt; // the clock waits on the title screen

    if (k.phase === "countdown" && k.t >= COUNTDOWN) k.phase = "racing";
    if (k.phase === "racing") {
      k.race += dt;
      if (c.dist >= (FIN_DEV || track.length - START_GAP)) {
        k.phase = "finished";
        onFinish(k.race);
      }
    }

    let input = controls.current;
    if (DEMO) input = autopilot(c, track);
    if (k.phase === "title") {
      // on the title screen the car cruises the road by itself, at an easy pace
      const ap = autopilot(c, track);
      input = { ...ap, up: ap.up && c.v < 29, down: ap.down || c.v > 34 };
    }
    const driving = k.phase === "racing" || k.phase === "free" || k.phase === "title";
    if (HOLD && k.race > HOLD_AT) {
      input = { up: true, down: false, left: HOLD === "left", right: HOLD === "right" };
    }
    // fixed small sub-steps keep the handling identical at any frame rate
    const steps = Math.max(1, Math.ceil(dt / (1 / 90)));
    for (let i = 0; i < steps; i++) stepCar(c, input, track, dt / steps, driving);
    if (k.phase === "title") {
      // the cruising car on the menu goes dead straight down the middle, never yawed or angled
      c.x = 0;
      c.vx = 0;
      c.lv = 0;
      c.vel = 0;
      c.slip = 0;
      c.slipV = 0;
      c.yaw = 0;
      c.steer = 0;
      c.drift = 0;
      c.v = 29; // a steady cruise, so there is no speeding up or slowing down to tilt the car
    }
    if (k.phase === "title") c.s = MENU_S; // the menu is a loop: the car stays put and the world moves past it
    if (k.phase === "finished") c.v *= 1 - Math.min(1, 1.2 * dt);

    const sp = clamp(c.v / MAX_SPEED, 0, 1);
    carFx.v = c.v;
    carFx.steer = c.steer;
    carFx.drift = c.drift;
    carFx.slide = c.driftDir * c.drift;
    carFx.delta = c.delta;
    // a slide breaking away gives the camera a quick kick
    if (c.drift > 0.35 && f.prevDrift <= 0.35) f.kick = 1;
    f.prevDrift = c.drift;
    f.kick *= Math.exp(-4 * dt);
    carFx.braking = (k.phase === "racing" || k.phase === "free") && !!input.down && c.v > 0.5;
    carFx.hit = c.hit;
    carFx.wallSide = c.wallSide;
    // the car is silent on the main menu
    if (k.phase === "title") silenceCar();
    else updateAudio(sp, input.up ? 1 : 0, c.v, c.hit, c.rpm);

    // longitudinal acceleration, smoothed. Drives pitch, FOV kick and camera pull.
    const rawAccel = (c.v - f.prevV) / Math.max(dt, 1e-4);
    f.prevV = c.v;
    f.accel += (rawAccel - f.accel) * damp(6, dt);

    // time of day follows lap progress
    // (on the free-roam map the light swings slowly from sunset to dusk and back, lap after lap)
    mood.t =
      mode === "free" ? 0.5 - 0.5 * Math.cos((c.dist / track.length) * Math.PI * 2) : smoothstep(0.02, 0.85, c.dist / track.length) * 0.3; // the lap stays a rich sunset: it only deepens a little

    // ---- place the car on the road
    track.sample(c.s, sample);
    tmp.pos.copy(sample.p).addScaledVector(sample.rb, c.x);
    // The nose shows what the wheel is doing straight away: the drawn angle is the
    // physical heading plus a lead that follows the steering, so pressing a key
    // visibly turns the car instead of waiting for the path to catch up.
    const lead = c.steer * 0.2 * clamp(c.v / 18, 0, 1);
    // A slide is drawn bigger than it is: the physical slip is kept small so the
    // car stays controllable, but on screen the nose swings round to about 40
    // degrees, the way a drifting car should look.
    const slideLook = c.driftDir * c.drift * 0.14;
    tmp.fwd.copy(sample.t).applyAxisAngle(sample.n, -(c.yaw + lead + slideLook));

    // body motion: nose lifts on throttle, dives on brakes, leans out of bends
    // The body sits on springs, not on a smoothing filter: it settles into the new
    // lean with a soft overshoot, which is what makes weight shifts feel fluid. Pitch
    // and roll are slightly underdamped; the heave (the whole body rising and sinking)
    // is a stiffer, faster spring that kicks when you hit a wall.
    const sdt = Math.min(dt, 1 / 30);
    const pitchT = clamp(-f.accel * 0.0013, -0.04, 0.065);
    f.pitchV += (52 * (pitchT - f.pitch) - 7.2 * f.pitchV) * sdt;
    f.pitch += f.pitchV * sdt;
    const rollT = clamp(c.lat * 0.0036 + c.driftDir * c.drift * 0.03, -0.14, 0.14);
    f.rollV += (44 * (rollT - f.roll) - 6.4 * f.rollV) * sdt;
    f.roll += f.rollV * sdt;
    if (c.bump !== f.bump) {
      f.bump = c.bump;
      f.heaveV -= 0.7; // a knock pushes the body down on its springs
      f.pitchV += 0.12;
    }
    const heaveT = -Math.abs(rollT) * 0.12 - clamp(f.accel * 0.0002, -0.012, 0.02);
    f.heaveV += (95 * (heaveT - f.heave) - 8.5 * f.heaveV) * sdt;
    f.heave = clamp(f.heave + f.heaveV * sdt, -0.07, 0.05);
    if (k.phase === "title") {
      // on the menu the car stands perfectly level, side-on: no nose dip, lean or bounce
      f.pitch = f.pitchV = f.roll = f.rollV = f.heave = f.heaveV = 0;
    }

    const g = carRef.current;
    if (g) {
      // on the menu the car stands right over the road markings, which sit a few centimetres above
      // the tarmac: it is lifted just clear of them, so the lines do not cut across the tyres
      g.position.copy(tmp.pos).addScaledVector(sample.n, f.heave + (k.phase === "title" ? 0.09 : 0.035));
      g.up.copy(sample.n); // the car leans with the road
      // aim along the road FROM where the car now is: aiming from the unlifted point tipped the
      // nose down by the angle of the lift (a 9 cm lift over a metre is five degrees)
      g.lookAt(g.position.x + tmp.fwd.x, g.position.y + tmp.fwd.y, g.position.z + tmp.fwd.z);
      g.rotateX(f.pitch);
      // the body leans out of the turn: the outer side dips, as on a real car
      g.rotateZ(-f.roll * 0.9 - c.steer * 0.05 * clamp(c.v / 18, 0, 1));
      g.updateMatrixWorld(true);
      // The rear tyres' contact points are worked out from the road surface and the
      // car's drawn heading, not from the body (which pitches and rolls and would
      // sink the marks under the road). The car's local +x is its left.
      carFx.axis.crossVectors(sample.n, tmp.fwd).normalize();
      carFx.rl.copy(tmp.pos).addScaledVector(tmp.fwd, -1.34).addScaledVector(carFx.axis, -0.83).addScaledVector(sample.n, 0.035);
      carFx.rr.copy(tmp.pos).addScaledVector(tmp.fwd, -1.34).addScaledVector(carFx.axis, 0.83).addScaledVector(sample.n, 0.035);
      carFx.fl.copy(tmp.pos).addScaledVector(tmp.fwd, 1.39).addScaledVector(carFx.axis, -0.83).addScaledVector(sample.n, 0.035);
      carFx.fr.copy(tmp.pos).addScaledVector(tmp.fwd, 1.39).addScaledVector(carFx.axis, 0.83).addScaledVector(sample.n, 0.035);
    }

    // On the menu the sun swings round to sit ahead of the side-on camera, a little to one
    // side and low, so it fills the background behind the cruising car; in the game it is
    // back where it always is.
    // The menu's sun stands ahead of the side-on camera; in the race it is fixed in the world.
    // Pressing Start used to snap one to the other in a single frame, which is a visible jump
    // in the sky, the glow and every light, so the two are now blended over about a second.
    {
      tmp.right.copy(sample.rb).multiplyScalar(0.93).addScaledVector(tmp.fwd, 0.38);
      tmp.right.y = 0;
      tmp.right.normalize();
      const flat = Math.hypot(SUN_DIR[0], SUN_DIR[2]);
      sunBlend.current += ((k.phase === "title" ? 1 : 0) - sunBlend.current) * damp(3.5, dt);
      const w = sunBlend.current;
      const mx = tmp.right.x * 0.995;
      const mz = tmp.right.z * 0.995;
      const rx = Math.sin(track.sunAz + 0.12) * flat;
      const rz = Math.cos(track.sunAz + 0.12) * flat;
      liveSun[0] = rx + (mx - rx) * w;
      liveSun[1] = SUN_DIR[1] + (0.16 - SUN_DIR[1]) * w;
      liveSun[2] = rz + (mz - rz) * w;
    }

    // ---- chase camera
    // The camera rides the road behind the car at a fixed distance, so it can
    // never fall behind at speed. Only its sideways position is smoothed, which
    // lets the car drift across the frame when it changes lane, and lets a
    // slide show up as the car turning against a steady view.
    if (!f.init) {
      f.camX = c.x;
      f.init = true;
    }
    f.pull += (clamp(f.accel * 0.004, -0.3, 0.35) - f.pull) * damp(5, dt);
    f.dc += (c.drift - f.dc) * damp(3.5, dt); // the camera takes a moment to react to a slide
    // at the finish the camera pulls up and back, to show the whole car on its way out
    f.fin += ((k.phase === "finished" ? 1 : 0) - f.fin) * damp(k.phase === "finished" ? 0.9 : 6, dt);
    const back = 4.9 + f.pull - 0.25 * f.dc + 10 * f.fin; // a slide still pulls in a touch, but far less than before, so the car stays in view
    const height = 1.45 + 0.7 * f.dc + 4 * f.fin; // in a slide the camera rises a little, so the tyre marks behind the car are in view
    // While you are steering or sliding the camera only partly follows the car
    // across the road, which is what gives the swing. Once things calm down it
    // glides back to sit directly behind the car, so it never stays stuck at the
    // angle a drift left it at.
    const calm = c.drift < 0.15 && Math.abs(c.steer) < 0.12 && c.hit < 0.1;
    f.follow += ((calm ? 1 : 0.6) - f.follow) * damp(calm ? 1.5 : 5, dt);
    f.camX += (c.x * f.follow - f.camX) * damp(4.5, dt);
    track.sample(c.s - back, behind);
    // in a slide the camera swings out to the outside of the corner, so the car is
    // seen three-quarters from behind with the road bending away ahead
    tmp.want.copy(behind.p).addScaledVector(behind.rb, f.camX - c.driftDir * f.dc * 0.4);
    tmp.want.y += height;
    f.pos.copy(tmp.want);
    // the look direction follows the road tangent through a light filter, which
    // absorbs any last bit of unevenness without making the camera lag
    if (f.dir.lengthSq() < 0.5) f.dir.copy(sample.t);
    f.dir.lerp(sample.t, damp(14, dt)).normalize();

    const cam = state.camera as THREE.PerspectiveCamera;
    cam.position.copy(f.pos);

    // look past the car, bending towards where the road goes next
    track.sample(c.s + 26, ahead);
    tmp.look.copy(tmp.pos).addScaledVector(f.dir, 12);
    tmp.look.lerp(ahead.p.clone().addScaledVector(ahead.rb, (c.x * 0.3 * (1 - f.follow)) / 0.4), 0.18);
    // aim a little above the horizon, so the sky and the far distance fill the frame
    tmp.look.y += 0.95 - 0.7 * f.dc; // ...and tips down to take them in
    tmp.look.addScaledVector(ahead.rb, c.driftDir * f.dc * 0.3); // a hint of look towards the corner

    // a faint hum at speed, a little more in a slide or under boost
    const t = state.clock.elapsedTime;
    const boostAmt = clamp(c.boost / 0.4, 0, 1);
    const shake = sp * sp * 0.005 + c.drift * 0.006 + boostAmt * 0.02 + f.kick * 0.05; // a wall hit does not shake the camera
    cam.position.x += Math.sin(t * 53) * shake;
    cam.position.y += Math.sin(t * 67 + 1) * shake * 0.7;

    // The start: while 3, 2, 1 count down the camera shows the car from three different
    // angles (a front three-quarter, the side, then low at the tail), each drifting
    // slowly, and in the last moments it sweeps round behind the car to the chase view.
    let intro = 0;
    if ((k.phase === "countdown" || k.phase === "title") && !ORBIT) {
      let ang = 0;
      let rad = 0;
      let hgt = 0;
      if (k.phase !== "title") {
        const shot = Math.min(2, Math.floor(k.t));
        const u = k.t - shot; // 0..1 within the shot
        const SHOTS: [number, number, number, number, number, number][] = [
          // angle from behind (rad, + is the car's right), distance, height, and where each ends up
          [-2.35, 6.8, 0.6, -2.0, 6.0, 0.75], // front, left three-quarter, low, pushing in
          [1.6, 7.2, 1.15, 1.32, 7.0, 1.05], // the right side, easing forward
          [-0.7, 4.6, 0.6, -0.4, 3.7, 0.55], // low and close behind the tail, left side
        ];
        const [a0, r0, h0, a1, r1, h1] = SHOTS[shot];
        const e = u * u * (3 - 2 * u);
        ang = a0 + (a1 - a0) * e;
        rad = r0 + (r1 - r0) * e;
        hgt = h0 + (h1 - h0) * e;
      }
      if (k.phase === "title") {
        // a tracking shot alongside the car as it cruises: low, from its left side, so the car
        // moves right to left across the frame with the scenery sliding by behind it
        const tt = state.clock.elapsedTime;
        tmp.intro.copy(tmp.pos)
          .addScaledVector(sample.rb, -(7.4 + Math.sin(tt * 0.3) * 0.9))
          .addScaledVector(sample.n, 1.0 + Math.sin(tt * 0.23) * 0.2)
          .addScaledVector(tmp.fwd, -0.4 + Math.sin(tt * 0.17) * 0.7);
        tmp.introLook.copy(tmp.pos).addScaledVector(sample.n, 0.65).addScaledVector(tmp.fwd, 2.3);
      } else {
        tmp.intro.copy(tmp.pos)
          .addScaledVector(tmp.fwd, -Math.cos(ang) * rad)
          .addScaledVector(sample.rb, Math.sin(ang) * rad)
          .addScaledVector(sample.n, hgt);
        tmp.introLook.copy(tmp.pos).addScaledVector(sample.n, 0.6).addScaledVector(tmp.fwd, 0.2);
      }
      // glide from wherever the title camera was into the first countdown shot
      if (k.phase === "title") {
        f.tPos.copy(tmp.intro);
        f.tLook.copy(tmp.introLook);
      } else if (k.t < 0.8 && !f.cut) {
        const g = smoothstep(0, 0.8, k.t);
        tmp.intro.lerpVectors(f.tPos, tmp.intro, g);
        tmp.introLook.lerpVectors(f.tLook, tmp.introLook, g);
      }
      // hand over to the chase camera over the last second
      const w = k.phase === "title" ? 1 : 1 - smoothstep(COUNTDOWN - 1.0, COUNTDOWN, k.t);
      intro = w;
      cam.position.lerp(tmp.intro, w);
      tmp.look.lerp(tmp.introLook, w);
    }
    if (k.phase !== "title" && k.t >= 0.8) f.cut = false;
    f.intro = intro;

    // bank the camera into the turn
    f.camRoll += (c.steer * sp * 0.055 - f.camRoll) * damp(5, dt);
    tmp.view.subVectors(tmp.look, cam.position).normalize();
    // the camera banks with the road a little, so a sweeper feels like a sweeper
    cam.up.copy(UP).lerp(sample.n, 0.45).normalize().applyAxisAngle(tmp.view, f.camRoll);
    cam.lookAt(tmp.look);

    if (ORBIT) {
      // dev-only: circle the car to inspect the model
      const a = t * 0.6;
      cam.position.set(tmp.pos.x + Math.sin(a) * 6.5, tmp.pos.y + 1.6, tmp.pos.z + Math.cos(a) * 6.5);
      cam.up.copy(UP);
      cam.lookAt(tmp.pos.x, tmp.pos.y + 0.55, tmp.pos.z);
    }

    // field of view opens up with speed and kicks on acceleration
    const fovT = 55 - f.intro * 9 + f.dc * 3 + f.kick * 2 + Math.pow(sp, 1.5) * 4 + clamp(f.accel * 0.02, -0.8, 1) + boostAmt * 5;
    f.fov += (fovT - f.fov) * damp(5, dt);
    if (Math.abs(cam.fov - f.fov) > 0.02) {
      cam.fov = f.fov;
      cam.updateProjectionMatrix();
    }

    // ---- time-of-day lighting
    const L = lights.current;
    const m = mood.t;
    // the menu look eases in and out, and darkens and reddens everything
    menuLook.t += ((menu ? 1 : 0) - menuLook.t) * damp(3, dt);
    // in a city stretch the sky goes dark and starry, like a city at night
    cityLook.t += ((menu ? 0 : track.cityAt(c.s)) - cityLook.t) * damp(1.8, dt);
    const M = Math.max(menuLook.t, cityLook.t);
    if (L.fog) L.fog.color.copy(cols.fogA).lerp(cols.fogB, m).multiplyScalar(1 - 0.5 * M);
    // inside the tunnel the daylight is gone: only the neon lights the car
    const tun = track.tunnelAt(c.s);
    const open = 1 - tun * 0.82;
    if (L.ambient) {
      L.ambient.intensity = (0.62 - m * 0.25) * (1 - tun * 0.45) * (1 - 0.6 * M);
      L.ambient.color.copy(cols.ambA).lerp(cols.ambB, m);
    }
    if (L.hemi) L.hemi.intensity = (0.55 - m * 0.2) * open * (1 - 0.65 * M);
    if (L.sun) {
      L.sun.position.set(liveSun[0] * 100, liveSun[1] * 100 + 25, liveSun[2] * 100);
      L.sun.intensity = (3.6 - m * 1.9) * (1 - tun * 0.93) * (1 - 0.4 * M);
      L.sun.color.copy(cols.sunA).lerp(cols.sunB, m);
    }

    // speed effects
    // speed blur: the edges of the frame smear towards the centre, more the faster you go
    radialBlur.strength = Math.pow(clamp((sp - 0.35) / 0.65, 0, 1), 1.4) * 0.085 + boostAmt * 0.04;
    radialBlur.setAspect(state.size.width / state.size.height);
    caOffset.set(sp * sp * 0.0016 + boostAmt * 0.0025, sp * sp * 0.0008 + boostAmt * 0.0012);

    if (process.env.NODE_ENV !== "production") {
      const rec = (window as unknown as { __rec?: number[][] }).__rec;
      if (rec) rec.push([state.clock.elapsedTime, c.x, c.vx, c.v, c.steer, c.yaw, cam.position.x, cam.position.y, cam.position.z, rawDt]);
    }

    // ---- HUD, written straight to the DOM so React never re-renders per frame
    const h = hud.current;
    if (h.speed) h.speed.textContent = String(toMph(c.v));
    if (h.needle) h.needle.setAttribute("transform", `rotate(${-135 + 270 * sp} 100 100)`);
    if (h.gear) {
      const mph = toMph(c.v);
      h.gear.textContent = `\u25B2 ${mph < 3 ? "N" : c.gear + 1}`;
    }
    if (h.time) h.time.textContent = formatTime(k.race);
    if (h.charge) {
      h.charge.style.transform = `scaleX(${c.boost > 0 ? clamp(c.boost / 1.5, 0, 1) : c.charge})`;
      h.charge.style.background = c.boost > 0 ? "#fff1de" : "linear-gradient(90deg,#b06bff,#ff4fb0)";
    }
    if (h.banner) {
      let text = "";
      if (k.phase === "countdown") {
        const left = Math.ceil(COUNTDOWN - k.t);
        text = left > 0 ? String(left) : "GO!";
      } else if (k.phase === "racing" && k.race < 0.9) text = "GO!";

      h.banner.textContent = text;
    }
  });

  return (
    <>
      <fog
        ref={(fg) => void (lights.current.fog = fg)}
        attach="fog"
        args={[PALETTE.fog, 650, 5200]}
      />
      <ambientLight
        ref={(l) => void (lights.current.ambient = l)}
        intensity={0.62}
        color="#a266d6"
      />
      <hemisphereLight
        ref={(l) => void (lights.current.hemi = l)}
        args={["#9a4cc0", "#14061f", 0.55]}
      />
      <directionalLight
        ref={(l) => void (lights.current.sun = l)}
        position={[SUN_DIR[0] * 100, SUN_DIR[1] * 100 + 25, SUN_DIR[2] * 100]}
        intensity={3.6}
        color="#ff8a50"
      />
      <Suspense fallback={null}>
        <Scenery track={track} menu={menu} />
      </Suspense>
      <Skids />
      <Sparks />
      <Smoke />
      <group ref={carRef}>
        <Suspense fallback={null}>
          <Car />
        </Suspense>
      </group>
      <EffectComposer multisampling={msaa}>
        {IS_MOBILE ? <></> : <primitive object={radialBlur} dispose={null} />}
        <Bloom
          mipmapBlur
          intensity={menu ? 0.5 : 0.95}
          radius={0.6}
          luminanceThreshold={0.9}
          luminanceSmoothing={0.2}
        />
        <HueSaturation saturation={menu ? 0 : 0.04} />
        {IS_MOBILE ? <></> : <ChromaticAberration offset={caOffset} radialModulation={false} modulationOffset={0} />}
        <Vignette eskil={false} offset={menu ? 0.02 : 0.2} darkness={menu ? 1.0 : 0.9} />
        {menu ? <Noise opacity={0.16} /> : <></>}
      </EffectComposer>
    </>
  );
}

function formatTime(t: number) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const ms = Math.floor((t * 1000) % 1000);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}:${String(ms).padStart(3, "0")}`;
}

const OUTLINE =
  "3px 3px 0 #12041f, -1.5px -1.5px 0 #12041f, 1.5px -1.5px 0 #12041f, -1.5px 1.5px 0 #12041f, 1.5px 1.5px 0 #12041f";

// the gauge runs up a diagonal and bends into a straight, like the bar in the
// arcade reference
// the speed dial: 0 to 10 round 270 degrees, from the lower left clockwise to the lower right
const dialPoint = (a: number, r: number) => {
  const t = (a * Math.PI) / 180;
  return [100 + r * Math.sin(t), 100 - r * Math.cos(t)] as const;
};
const DIAL_TICKS = Array.from({ length: 51 }, (_, i) => {
  const a = -135 + 5.4 * i;
  const major = i % 5 === 0;
  const [x1, y1] = dialPoint(a, major ? 70 : 74);
  const [x2, y2] = dialPoint(a, 82);
  return { key: i, x1, y1, x2, y2, major };
});
const DIAL_LABELS = Array.from({ length: 11 }, (_, n) => {
  const [x, y] = dialPoint(-135 + 27 * n, 56);
  return { n, x, y };
});
// the red zone: the last unit of the scale
const DIAL_RED = (() => {
  const [x1, y1] = dialPoint(108, 76);
  const [x2, y2] = dialPoint(135, 76);
  return `M ${x1} ${y1} A 76 76 0 0 1 ${x2} ${y2}`;
})();

function Flag() {
  return (
    <svg width="34" height="34" viewBox="0 0 6 6" shapeRendering="crispEdges" aria-hidden>
      {Array.from({ length: 36 }, (_, i) => {
        const x = i % 6;
        const y = Math.floor(i / 6);
        return (x + y) % 2 === 0 ? (
          <rect key={i} x={x} y={y} width="1" height="1" fill="#fff" />
        ) : null;
      })}
    </svg>
  );
}

/** A very soft dark pool, drawn by a tiny shader instead of a texture: the darkness is
 *  densest in the middle and falls away smoothly to nothing, so there is no ring or
 *  edge anywhere. Higher falloff means a tighter pool. */
export default function Game() {
  const [mode, setMode] = useState<Mode>("race");
  const boot = useRef<Phase>("title");
  const [switching, setSwitching] = useState(false);
  // quality follows the frame rate: if it falls, the resolution and the edge smoothing come down
  const [lowQ, setLowQ] = useState(IS_MOBILE);
  // The menu is only shown once everything has loaded and the shaders are compiled, so it
  // never appears half-built; until then the portfolio's loading cover is on top.
  const { progress, active } = useProgress();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    const id = window.setTimeout(() => setReady(true), progress >= 100 && !active ? 1200 : 14000);
    return () => window.clearTimeout(id);
  }, [progress, active, ready]);
  const mountedAt = useRef(0);
  if (mountedAt.current === 0) mountedAt.current = performance.now();
  const [res, setRes] = useState(IS_MOBILE ? 1 : 1.5); // render scale: steps down once if the machine cannot keep up, and stays there
  // the result of a finished race: the time, and the best so far
  const [result, setResult] = useState<{ time: number; best: number; isBest: boolean } | null>(null);
  const finish = (time: number) => {
    let best = Infinity;
    try {
      best = Number(localStorage.getItem("hushdrive:best") ?? Infinity) || Infinity;
    } catch {}
    const isBest = time < best;
    if (isBest) {
      best = time;
      try {
        localStorage.setItem("hushdrive:best", String(time));
      } catch {}
    }
    setResult({ time, best, isBest });
  };
  const track = useMemo(
    () => (mode === "free" ? buildTrack(FREE_SEGMENTS, FREE_ELEVATION) : buildTrack()),
    [mode],
  );
  const controls = useControls();
  const hud = useRef<Hud>({
    speed: null,
    time: null,
    banner: null,
    needle: null,
    gear: null,
    charge: null,
  });
  const reset = useRef<() => void>(() => {});
  const [started, setStarted] = useState(false);
  // Choosing the other map rebuilds the world, which takes a moment: a plain "Loading"
  // cover is shown first so the screen does not just freeze.
  const go = (want: Mode) => {
    startAudio();
    setStarted(true);
    if (want === mode) {
      window.dispatchEvent(new Event(want === "free" ? "hushdrive:free" : "hushdrive:start"));
      return;
    }
    boot.current = want === "free" ? "free" : "countdown";
    setSwitching(true);
    window.setTimeout(() => setMode(want), 80);
  };
  useEffect(() => {
    if (!switching) return;
    const id = window.setTimeout(() => setSwitching(false), 700);
    return () => window.clearTimeout(id);
  }, [mode, switching]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      startAudio();
      if (e.code === "Escape") {
        setResult(null);
        setStarted(false);
        window.dispatchEvent(new Event("hushdrive:title"));
      }
      if (e.code === "KeyR") {
        reset.current();
        setResult(null);
        setStarted(true);
      }
      if (e.code === "KeyM") setMuted(!isMuted());
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      stopAudio();
    };
  }, []);

  return (
    <div
      className={`${hudFont.className} fixed inset-0 touch-none select-none overflow-hidden overscroll-none bg-[#0a0a0a] text-white`}
      onContextMenu={IS_MOBILE ? (e) => e.preventDefault() : undefined}
    >
      <Canvas
        dpr={res}
        camera={{ fov: 55, near: 1.2, far: 6000, position: [0, 4, 10] }}
        gl={{ antialias: false, toneMapping: THREE.NoToneMapping }}
      >
        {/* Resizing the canvas or rebuilding the post-processing buffers makes the picture blink,
            so quality only ever steps DOWN, a couple of times at most, and never back up */}
        <PerformanceMonitor
          onDecline={() => {
            // the first seconds are slow while everything loads and compiles; that is not the
            // machine being too slow, and resizing then would blink the screen at the worst time
            if (performance.now() - mountedAt.current < 15000) return;
            setRes((r) => (r > 1.2 ? 1.25 : 1));
            setLowQ(true);
          }}
          flipflops={2}
          onFallback={() => {
            if (performance.now() - mountedAt.current < 15000) return;
            setRes(1);
            setLowQ(true);
          }}
        />
        {/* compile every material up front, including the race scenery that is hidden on the menu,
            so pressing Start does not stall while the shaders build */}
        <Preload all />
        <World
          key={mode}
          mode={mode}
          boot={boot.current}
          menu={!started}
          msaa={IS_MOBILE ? 0 : lowQ ? 2 : 4}
          onFinish={finish}
          track={track}
          controls={controls}
          hud={hud}
          onReady={(fn) => (reset.current = fn)}
        />
      </Canvas>

      {!PREVIEW && <DriveLoading done={ready} />}

      {/* top bar */}
      {!PREVIEW && ready && <MusicPlayer started={started} />}
      {!PREVIEW && ready && !started && !switching && (
        <div
          className="absolute inset-x-0 top-0 z-20 flex items-start justify-between p-4 text-sm"
          style={{ fontFamily: "var(--font-sans)" }}
        >
          <div className="leading-tight">
            <a href="/" aria-label={`${site.name}, back to home`} className="block text-white">
              &gt; {site.name}
            </a>
            <div className="ml-2.5 text-white/55">{site.role}</div>
          </div>
          <div className="text-white/55">Beta version 1.0</div>
        </div>
      )}
      {!PREVIEW && ready && !started && !switching && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[16%] z-20 flex justify-center gap-6">
          <div className="pointer-events-auto">
            <ScheduleCTA label="Race" onClick={() => go("race")} className="!text-white !text-base" />
          </div>
          <div className="pointer-events-auto">
            <ScheduleCTA label="Free roam" onClick={() => go("free")} className="!text-white !text-base" />
          </div>
        </div>
      )}
      {result && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-6 text-center backdrop-blur-md animate-[drivefade_0.9s_ease-out_0.7s_both]" style={{ background: "rgba(8,3,20,0.45)" }}>
          <div className="text-sm tracking-[0.4em] text-white/70">RACE COMPLETE</div>
          <div className="text-[5rem] font-black leading-none tabular-nums" style={{ textShadow: OUTLINE }}>
            {formatTime(result.time)}
          </div>
          <div className="text-xs tracking-[0.3em] text-white/70">
            {result.isBest ? "NEW BEST TIME" : `BEST  ${formatTime(result.best)}`}
          </div>
          <div className="mt-4 flex gap-6">
            <ScheduleCTA
              label="Restart"
              className="!text-white !text-base"
              onClick={() => {
                reset.current();
                setResult(null);
              }}
            />
            <ScheduleCTA
              label="Main menu"
              className="!text-white !text-base"
              onClick={() => {
                setResult(null);
                setStarted(false);
                window.dispatchEvent(new Event("hushdrive:title"));
              }}
            />
          </div>
        </div>
      )}
      {IS_MOBILE && started && !result && !switching && <TouchControls controls={controls} />}
      {IS_MOBILE && <MobileExtras started={started} />}
      {switching && (
        <div className="absolute inset-0 z-30 grid place-items-center bg-black text-sm tracking-[0.3em] text-white/70">
          LOADING
        </div>
      )}
      <div style={{ opacity: started ? 1 : 0, transition: "opacity 0.6s" }} className={`pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between ${IS_MOBILE ? "px-5 py-3" : "p-6"}`}>
        <div
          className={`flex items-center gap-3 font-extrabold tracking-wide ${IS_MOBILE ? "text-xl" : "text-[1.7rem]"}`}
          style={{ textShadow: OUTLINE }}
        >
          <span className={mode === "free" ? "hidden" : "contents"}>
            <Flag />
            <span>TIME</span>
          </span>
          <span ref={(el) => void (hud.current.time = el)} className={`tabular-nums ${mode === "free" ? "hidden" : ""}`}>
            00:00:000
          </span>
        </div>
        <a
          href="/"
          aria-label="Exit"
          title="Exit"
          className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full text-white transition-transform hover:-translate-y-0.5 hover:bg-white/10"
        >
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.6))" }}>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </a>
      </div>

      <div
        ref={(el) => void (hud.current.banner = el)}
        className={`pointer-events-none absolute inset-x-0 text-center font-black leading-none tracking-wider text-white ${IS_MOBILE ? "top-[18%] text-[5rem]" : "top-[26%] text-[9rem]"}`}
        style={{ textShadow: `${OUTLINE}, 8px 8px 0 #6a1fd0` }}
      />

      {/* speed dial: a round analogue gauge, 0 to 10 for 0 to 250 mph, with the speed
          read out in a small amber display below the needle */}
      <div style={{ opacity: started ? 1 : 0, transition: "opacity 0.6s" }} className={`pointer-events-none absolute bottom-6 right-7 w-[15.5rem] ${IS_MOBILE ? "hidden" : ""}`}>
        <svg viewBox="0 0 200 200" className="w-full overflow-visible" style={{ opacity: 0.6 }} aria-hidden>
          <defs>
            <linearGradient id="dialRing" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#e9dc8a" />
              <stop offset="1" stopColor="#8fe05a" />
            </linearGradient>
          </defs>
          <circle cx="100" cy="100" r="92" fill="rgba(14,6,22,0.62)" />
          <circle cx="100" cy="100" r="92" fill="none" stroke="url(#dialRing)" strokeWidth="2.2" strokeDasharray="420 160" strokeDashoffset="-60" strokeLinecap="round" opacity="0.9" />
          <path d={DIAL_RED} fill="none" stroke="#d62b2b" strokeWidth="7" />
          {DIAL_TICKS.map((t) => (
            <line key={t.key} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="#f6ecd9" strokeWidth={t.major ? 2 : 1} strokeLinecap="round" />
          ))}
          {DIAL_LABELS.map((l) => (
            <text key={l.n} x={l.x} y={l.y} fill="#f6ecd9" fontSize="14" fontWeight="700" textAnchor="middle" dominantBaseline="central" style={{ fontFamily: "inherit" }}>
              {l.n}
            </text>
          ))}
          <text ref={(el) => void (hud.current.gear = el)} x="100" y="74" fill="#ffd9a0" fontSize="14" fontWeight="800" textAnchor="middle" dominantBaseline="central">
            ▲ N
          </text>
          <rect x="72" y="124" width="56" height="28" rx="3" fill="#150a10" stroke="rgba(255,200,140,0.25)" />
          <text
            ref={(el) => void (hud.current.speed = el)}
            x="100"
            y="138.5"
            fill="#ffb35c"
            fontSize="21"
            fontWeight="800"
            textAnchor="middle"
            dominantBaseline="central"
            style={{ filter: "drop-shadow(0 0 4px rgba(255,150,60,0.7))" }}
          >
            0
          </text>
          <g ref={(el) => void (hud.current.needle = el)} transform="rotate(-135 100 100)">
            <polygon points="98.6,100 101.4,100 100.6,28 99.4,28" fill="#f3dcae" />
            <polygon points="98.2,100 101.8,100 101.4,118 98.6,118" fill="#f3dcae" />
          </g>
          <circle cx="100" cy="100" r="4.2" fill="#f3dcae" />
          <text x="100" y="170" fill="#fff" fontSize="13" fontWeight="800" textAnchor="middle" dominantBaseline="central">
            MPH
          </text>
        </svg>
      </div>
    </div>
  );
}


/** Touch-only extras: a prompt to turn the phone sideways, and a fullscreen button. */
function MobileExtras({ started }: { started: boolean }) {
  const [portrait, setPortrait] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(orientation: portrait)");
    const on = () => setPortrait(mq.matches);
    on();
    mq.addEventListener("change", on);
    const fs = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", fs);
    return () => {
      mq.removeEventListener("change", on);
      document.removeEventListener("fullscreenchange", fs);
    };
  }, []);
  const canFull = typeof document !== "undefined" && document.fullscreenEnabled;
  return (
    <>
      {canFull && !started && (
        <button
          type="button"
          aria-label={full ? "Leave fullscreen" : "Fullscreen"}
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen();
            else void document.documentElement.requestFullscreen().catch(() => {});
          }}
          className="absolute right-4 top-12 z-20 grid h-10 w-10 place-items-center rounded-full border border-white/25 bg-black/30 text-white/80"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
          </svg>
        </button>
      )}
      {portrait && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-5 bg-[#0a0a0a] px-8 text-center">
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ animation: "driverot 2s ease-in-out infinite" }}>
            <rect x="7" y="3" width="10" height="18" rx="2" />
            <path d="M11 18h2" />
          </svg>
          <div className="text-sm tracking-[0.3em] text-white/80">ROTATE YOUR PHONE</div>
          <div className="max-w-xs text-xs leading-relaxed text-white/55">
            Turn on auto-rotate in your phone&rsquo;s settings (swipe down from the top and tap the
            rotation lock icon), then turn your phone sideways to play.
          </div>
          <style>{`@keyframes driverot{0%,20%{transform:rotate(0)}60%,100%{transform:rotate(-90deg)}}`}</style>
        </div>
      )}
    </>
  );
}
