"use client";

import { useEffect, useRef } from "react";

export interface Controls {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  /** Dev autopilot only: sets steering directly, -1 (left) to 1 (right). */
  axis?: number;
}

const MAP: Record<string, "left" | "right" | "up" | "down"> = {
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right",
  ArrowUp: "up",
  KeyW: "up",
  ArrowDown: "down",
  KeyS: "down",
};

/** Held-key state in a ref, so the game loop reads it without re-rendering. */
export function useControls() {
  const controls = useRef<Controls>({
    left: false,
    right: false,
    up: false,
    down: false,
  });

  useEffect(() => {
    const set = (e: KeyboardEvent, value: boolean) => {
      const k = MAP[e.code];
      if (!k) return;
      e.preventDefault();
      controls.current[k] = value;
    };
    const down = (e: KeyboardEvent) => set(e, true);
    const up = (e: KeyboardEvent) => set(e, false);
    const reset = () => {
      controls.current = { left: false, right: false, up: false, down: false };
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", reset);
    };
  }, []);

  return controls;
}
