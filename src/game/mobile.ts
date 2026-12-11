// Phones and tablets: the game switches to touch controls and a lighter look. A device counts as
// touch when its main pointer is a finger; a desktop with a mouse, even a touch laptop, does not.
// In development, ?mobile forces the touch version so it can be tried in a desktop browser.
export const IS_MOBILE =
  typeof window !== "undefined" &&
  (window.matchMedia("(pointer: coarse)").matches ||
    (process.env.NODE_ENV !== "production" && /[?&]mobile\b/.test(window.location.search)));
