import type { Metadata } from "next";
import { DriveLoader } from "./DriveLoader";

export const metadata: Metadata = {
  title: "Hush Drive",
  description: "A little sunset time trial.",
};

export default function DrivePage() {
  return <DriveLoader />;
}
