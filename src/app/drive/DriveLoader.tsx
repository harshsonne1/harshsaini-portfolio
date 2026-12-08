"use client";

import dynamic from "next/dynamic";
import { DriveLoading } from "@/game/DriveLoading";

// three.js is client-only and heavy, so it never loads for the rest of the
// portfolio and never renders on the server.
const Game = dynamic(() => import("@/game/Game"), {
  ssr: false,
  loading: () => <DriveLoading />,
});

export function DriveLoader() {
  return <Game />;
}
