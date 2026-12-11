import type { Metadata, Viewport } from "next";
import { DriveLoader } from "./DriveLoader";

export const metadata: Metadata = {
  title: "Hush Drive",
  description: "A little sunset time trial.",
};

// a fixed, full-screen view for touch: no pinch zoom, and the game runs under the notch
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function DrivePage() {
  return <DriveLoader />;
}
