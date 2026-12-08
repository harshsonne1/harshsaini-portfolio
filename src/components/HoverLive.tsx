"use client";

// A still that comes alive on hover: the picture sits in the tile, and while the pointer is over
// the card a live page (the same-origin `live` address) is brought in over it and faded in once
// it says it is ready. Leaving the card throws the live page away again, so nothing keeps
// running, or keeps a graphics context open, when it is not being looked at.

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

type HoverLiveProps = {
  src: string;
  alt: string;
  /** the page that is shown running while the card is hovered */
  live: string;
  title: string;
};

export function HoverLive({ src, alt, live, title }: HoverLiveProps) {
  const root = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  const [ready, setReady] = useState(false);

  // the card's own hit area sits over this tile, so the hover is read from the card itself
  useEffect(() => {
    const card = root.current?.closest(".exp-card");
    if (!card) return;
    const enter = () => setOn(true);
    const leave = () => {
      setOn(false);
      setReady(false);
    };
    card.addEventListener("mouseenter", enter);
    card.addEventListener("mouseleave", leave);
    return () => {
      card.removeEventListener("mouseenter", enter);
      card.removeEventListener("mouseleave", leave);
    };
  }, []);

  // the live page says when its first frames are up
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.data && e.data.hushdrive === "ready") setReady(true);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  return (
    <div ref={root} className="absolute inset-0">
      <Image src={src} alt={alt} fill sizes="100vw" unoptimized className="object-cover" />
      {on && (
        <iframe
          src={live}
          title={title}
          tabIndex={-1}
          aria-hidden="true"
          scrolling="no"
          className="absolute inset-0 block h-full w-full border-0 transition-opacity duration-700"
          style={{ opacity: ready ? 1 : 0, pointerEvents: "none" }}
        />
      )}
    </div>
  );
}
