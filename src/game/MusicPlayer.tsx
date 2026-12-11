"use client";

import { useEffect, useRef, useState } from "react";
import { IS_MOBILE } from "./mobile";

// Music from SoundCloud: a link to a track, a set or a profile is played through
// SoundCloud's own embedded player (nothing is copied or hosted here). The player
// stays visible in a corner, and begins when the game's Start button is pressed, which
// is the click browsers need before any sound may play.

interface SCWidget {
  play(): void;
  pause(): void;
  setVolume(v: number): void;
  bind(event: string, cb: () => void): void;
}
interface SCNamespace {
  Widget: ((iframe: HTMLIFrameElement) => SCWidget) & { Events: { READY: string } };
}
declare global {
  interface Window {
    SC?: SCNamespace;
  }
}

// the game's own playlist (the share link's tracking bits removed)
const DEFAULT_LINK = "https://soundcloud.com/harsh-saini-572088205/sets/hi-tech-minimal-techno";

let apiPromise: Promise<SCNamespace> | null = null;
function loadApi(): Promise<SCNamespace> {
  if (window.SC?.Widget) return Promise.resolve(window.SC);
  if (!apiPromise) {
    apiPromise = new Promise((resolve) => {
      const tag = document.createElement("script");
      tag.src = "https://w.soundcloud.com/player/api.js";
      tag.onload = () => resolve(window.SC as SCNamespace);
      document.head.appendChild(tag);
    });
  }
  return apiPromise;
}

/** `started` turns true when the player presses Start. */
export function MusicPlayer({ started }: { started: boolean }) {
  const link = DEFAULT_LINK;
  const [open, setOpen] = useState(false); // the full track list, or just the current track
  // SoundCloud's player is a heavy page of its own, so it is only brought in once the game
  // itself has had a moment to appear (or at once, if the player has already pressed Start)
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setArmed(true), IS_MOBILE ? 1500 : 3000);
    return () => window.clearTimeout(id);
  }, []);
  const show = armed || started;
  const frame = useRef<HTMLIFrameElement>(null);
  const widget = useRef<SCWidget | null>(null);
  const ready = useRef(false);
  const startedRef = useRef(started);
  startedRef.current = started;

  // each time the link changes a fresh player is attached to the new frame
  useEffect(() => {
    widget.current = null;
    ready.current = false;
    if (!link || !show) return;
    let alive = true;
    void loadApi().then((SC) => {
      if (!alive || !frame.current) return;
      const w = SC.Widget(frame.current);
      widget.current = w;
      w.bind(SC.Widget.Events.READY, () => {
        ready.current = true;
        w.setVolume(55);
        if (startedRef.current) w.play();
      });
    });
    return () => {
      alive = false;
    };
  }, [link, show]);

  // Start was pressed: this is the click that lets the player make sound
  useEffect(() => {
    if (started && ready.current) widget.current?.play();
  }, [started]);

  const src = link
    ? `https://w.soundcloud.com/player/?url=${encodeURIComponent(link)}&color=%23ff4fb0&auto_play=false&hide_related=true&show_comments=false&show_user=true&show_reposts=false&show_teaser=false&visual=false&show_artwork=false`
    : "";

  if (IS_MOBILE) {
    // phones: a small note button under the top bar opens the player; while closed the player
    // stays mounted (invisible) so the music keeps going. If the browser refuses to start sound
    // by itself, the play button inside the player does it.
    return (
      <>
        {started && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-label={open ? "Hide music" : "Show music"}
            aria-expanded={open}
            className="absolute left-[max(1rem,env(safe-area-inset-left))] top-12 z-20 grid h-10 w-10 place-items-center rounded-full border border-white/25 bg-black/30 text-white/80"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M9 18V5l11-2v13" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="17" cy="16" r="3" />
            </svg>
          </button>
        )}
        {show && (
          <iframe
            key={link}
            ref={frame}
            src={src}
            title="SoundCloud player"
            allow="autoplay"
            scrolling="no"
            frameBorder="0"
            className="absolute left-[max(1rem,env(safe-area-inset-left))] top-24 z-20 rounded-md transition-opacity duration-200"
            style={{
              width: 280,
              height: 120,
              opacity: open && started ? 0.95 : 0,
              pointerEvents: open && started ? "auto" : "none",
              filter: "invert(1) hue-rotate(180deg) brightness(0.88) contrast(1.05)",
            }}
          />
        )}
      </>
    );
  }

  return (
    <>
      <div className="absolute bottom-4 left-16 z-20 flex flex-col items-start gap-1.5">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={open ? "Hide playlist" : "Show playlist"}
          aria-expanded={open}
          className="px-1 py-0.5 text-white/70 transition-colors hover:text-white"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`transition-transform duration-300 ${open ? "rotate-180" : ""}`}
            aria-hidden
          >
            <path d="M3 10.5 8 5.5l5 5" />
          </svg>
        </button>
        {show && (
        <iframe
          key={link}
          ref={frame}
          src={src}
          title="SoundCloud player"
          allow="autoplay"
          scrolling="no"
          frameBorder="0"
          className="rounded-md opacity-95 transition-[height] duration-300"
          style={{
            width: 300,
            height: open ? 380 : 120,
            // SoundCloud has no dark theme, so the light player is inverted and its hues turned
            // back, which gives a dark panel while the artwork keeps its own colours
            filter: "invert(1) hue-rotate(180deg) brightness(0.88) contrast(1.05)",
            mixBlendMode: "normal",
          }}
        />
        )}
      </div>
    </>
  );
}
