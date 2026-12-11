"use client";

import { useEffect, useRef, useState } from "react";

// The pixel size of a tile's body, for tiles that change what they show with
// their height as well as their width. The frame offers a width container
// query (`@container/widget`) but nothing for height, and a tile cannot read
// its grid size (the dispatcher passes only `data`). Attach `ref` to an element
// that fills the body (`h-full w-full`); `size` is null until the first
// measurement (server render, or no ResizeObserver), so callers pick a sensible
// default layout for that case.

export interface TileSize {
  width: number;
  height: number;
}

export function useTileSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<TileSize | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[entries.length - 1]?.contentRect;
      if (!rect) return;
      const next = {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      setSize((prev) =>
        prev && prev.width === next.width && prev.height === next.height
          ? prev
          : next,
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { ref, size };
}
