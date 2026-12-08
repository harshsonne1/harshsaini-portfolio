// Every colour in the world lives here so the whole scene can be re-tinted
// from one place.
export const PALETTE = {
  // sky + haze (fog matches the horizon so distant things melt into it)
  // measured from the reference sky: peach at the horizon, hot pink, magenta, plum, deep violet
  horizon: "#ff9570",
  skyMid: "#e85aa0",
  skyMid2: "#6e3090",
  skyTop: "#2a1a4a",
  sunGlow: "#ff9a52",
  sunTop: "#ffffff",
  sunBottom: "#ffe58a",
  fog: "#ee6a78",

  // water + land
  seaNear: "#321262",
  seaMid: "#7a2a86",
  land: "#4d2278",
  sand: "#7a3ca4",
  cliff: "#1d0a38",

  // road
  road: "#34232c", // warm dark aubergine, measured from the reference road (#2F222B to #3C2731)
  verge: "#3a1450",
  wall: "#2a1342",
  edgeA: "#ff3d9a",
  edgeB: "#ffb347",
  dash: "#f4d9ff",
  chevron: "#c8ff3d",

  // scenery
  palmFrond: "#4a1424",
  palmTrunk: "#4a1650",
  hutBody: "#1e1038",
  hutRoof: "#c03a98",
  towerBody: "#5a2490",
  windowWarm: "#ffcf86",
  windowPink: "#ff7ac8",
  balloon: ["#ff4f9a", "#ffb347", "#7ae7ff", "#c8ff3d", "#b06bff"],
  sail: ["#ffe3f1", "#ff9fc9", "#ffd9a0"],
  hull: "#2b1050",
  // glowing things are pushed past 1.0 so bloom picks them up
  neonCore: "#fff3e2",
  chevronGlow: "#ffd83a",

  // car
  carBody: "#3a1c80",
  carGlass: "#0a0418",
  carDark: "#150a2c",
  tailLight: "#ff3b30",
  underglow: "#ff3d9a",
} as const;

/** Where the sun sits, as a unit vector. Fixed in the world. */
export const SUN_DIR: [number, number, number] = (() => {
  const v = [0.42, 0.17, -1];
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

/** Where the sun is right now. It is SUN_DIR in the game; the main menu swings it round to
 *  sit in front of the camera, so the sun is in the background of the shot. */
export const liveSun: [number, number, number] = [...SUN_DIR];

/** The same world a few hours later. The lap drifts from PALETTE to DUSK. */
export const DUSK = {
  horizon: "#a84478",
  skyMid: "#a8408a",
  skyMid2: "#4a2058",
  skyTop: "#241d2f",
  sunGlow: "#c0507a",
  fog: "#5a2878",
  seaNear: "#10062e",
  seaMid: "#271050",
} as const;
