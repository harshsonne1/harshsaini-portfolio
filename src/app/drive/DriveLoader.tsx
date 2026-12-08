"use client";

import dynamic from "next/dynamic";

// three.js is client-only and heavy, so it never loads for the rest of the
// portfolio and never renders on the server.
const Game = dynamic(() => import("@/game/Game"), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 grid place-items-center bg-[#2a0f5c] font-mono text-sm tracking-widest text-white">
      LOADING
    </div>
  ),
});

export function DriveLoader() {
  return <Game />;
}
