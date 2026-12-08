// Time of day for the current run: 0 = sunset, 1 = dusk. The game loop writes
// it every frame and the sky, sea, sun, fog and lights read it.
export const mood = { t: 0 };

// How much the dark, starry main-menu look is on: 0 in the game, 1 on the menu. The game
// loop eases it, and the sky, sun, sea, fog and lights read it.
export const menuLook = { t: 0 };

// How far into a city stretch the car is (0 in the open, 1 in the middle of one): the sky
// goes dark and starry, like a city at night.
export const cityLook = { t: 0 };

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
