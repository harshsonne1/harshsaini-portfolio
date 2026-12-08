"use client";

import { useEffect, useState } from "react";
import LayoutSkeleton from "@/components/LayoutSkeleton";

/**
 * The loading cover for the game: the portfolio's own LayoutSkeleton (a shimmer sweeping across
 * graduated strokes) on the portfolio's black. The skeleton plays one sweep and then removes
 * itself, so it is started again until the game says it is ready; when it is, the cover fades
 * out and unmounts.
 */
export function DriveLoading({ done = false }: { done?: boolean }) {
  const [round, setRound] = useState(0);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    if (done) return;
    const id = window.setInterval(() => setRound((r) => r + 1), 2900);
    return () => window.clearInterval(id);
  }, [done]);

  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(() => setGone(true), 650);
    return () => window.clearTimeout(id);
  }, [done]);

  if (gone) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[60] bg-[#0a0a0a]"
      style={{ opacity: done ? 0 : 1, transition: "opacity 0.6s ease" }}
    >
      <LayoutSkeleton key={round} color="#56565e" duration={1.8} pause={0.2} />
    </div>
  );
}
