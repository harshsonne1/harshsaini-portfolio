"use client";

import { useRef, type MutableRefObject, type PointerEvent, type ReactNode } from "react";
import type { Controls } from "./input";
import { startAudio } from "./audio";

type Key = "left" | "right" | "up" | "down";

// On-screen controls for touch: steering pads under the left thumb, gas and brake under the right.
// They set the same flags the keyboard sets, so the game itself is unchanged. Every button tracks
// its own finger, so steering and gas can be held together.
function Pad({
  controls,
  k,
  className,
  children,
  label,
}: {
  controls: MutableRefObject<Controls>;
  k: Key;
  className: string;
  children: ReactNode;
  label: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const press = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    startAudio();
    try {
      el.current?.setPointerCapture(e.pointerId);
    } catch {}
    controls.current[k] = true;
    el.current?.setAttribute("data-on", "1");
  };
  const release = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    controls.current[k] = false;
    el.current?.removeAttribute("data-on");
  };
  return (
    <div
      ref={el}
      role="button"
      aria-label={label}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
      className={`pointer-events-auto grid touch-none select-none place-items-center rounded-3xl border border-white/25 bg-[rgba(20,8,40,0.38)] text-white/80 backdrop-blur-sm transition-colors data-[on]:border-white/70 data-[on]:bg-[rgba(150,70,255,0.55)] ${className}`}
    >
      {children}
    </div>
  );
}

const Arrow = ({ dir }: { dir: 1 | -1 }) => (
  <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{ transform: dir < 0 ? "scaleX(-1)" : undefined }} aria-hidden>
    <path d="M9 5l7 7-7 7" />
  </svg>
);

export function TouchControls({ controls }: { controls: MutableRefObject<Controls> }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between px-[max(1.25rem,env(safe-area-inset-left))] pb-[max(1.1rem,env(safe-area-inset-bottom))]">
      <div className="flex gap-3">
        <Pad controls={controls} k="left" label="Steer left" className="h-[5.5rem] w-[5.5rem]">
          <Arrow dir={-1} />
        </Pad>
        <Pad controls={controls} k="right" label="Steer right" className="h-[5.5rem] w-[5.5rem]">
          <Arrow dir={1} />
        </Pad>
      </div>
      <div className="flex items-end gap-3 pr-[env(safe-area-inset-right)]">
        <Pad controls={controls} k="down" label="Brake" className="h-[4.5rem] w-[4.5rem] text-[0.7rem] font-extrabold tracking-[0.15em]">
          BRAKE
        </Pad>
        <Pad controls={controls} k="up" label="Gas" className="h-[7.25rem] w-[6rem] text-sm font-extrabold tracking-[0.2em]">
          GAS
        </Pad>
      </div>
    </div>
  );
}
