"use client";

import { useEffect } from "react";

/**
 * Publishes the height of the sticky preview bar as `--preview-bar-h`, so the
 * staff workspace's fixed side rail can start below the bar instead of under
 * it. The bar wraps onto more lines on narrower screens, so it is measured
 * rather than assumed.
 */
export function BarHeight({ targetId }: { targetId: string }) {
  useEffect(() => {
    const bar = document.getElementById(targetId);
    if (!bar) {
      return;
    }

    const root = document.documentElement;
    const publish = () => {
      root.style.setProperty("--preview-bar-h", `${bar.offsetHeight}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(bar);

    return () => {
      observer.disconnect();
      root.style.removeProperty("--preview-bar-h");
    };
  }, [targetId]);

  return null;
}
