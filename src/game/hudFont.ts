import { Orbitron } from "next/font/google";

// Wide, squared-off techno face for the HUD, close in spirit to the arcade
// lettering these games use.
export const hudFont = Orbitron({
  subsets: ["latin"],
  weight: ["600", "800", "900"],
  display: "swap",
});
