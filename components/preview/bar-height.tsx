"use client";

import { useEffect, useLayoutEffect } from "react";

/** The id of the sticky bar at the top of a preview page. */
export const PREVIEW_BAR_ID = "preview-bar";

/** Before paint in the browser. Layout effects never run on the server. */
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Publishes the height of the sticky preview bar as `--preview-bar-h`, so the
 * staff workspace's fixed side rail can start below the bar instead of under
 * it. `initial` is the bar's height on a desktop screen: the server-rendered
 * page uses it, so the rail is placed right before any script has run. The bar
 * wraps onto more lines on narrower screens, so it is then measured rather
 * than assumed.
 */
export function BarHeight({ initial, targetId }: { initial: string; targetId: string }) {
  useBeforePaint(() => {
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

  return <style>{`:root{--preview-bar-h:${initial}}`}</style>;
}
