"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface UseStickyScrollTrackOptions {
  /** Normalized thresholds separating scenes; length = sceneCount - 1, strictly ascending in (0, 1). */
  boundaries: readonly number[];
  /** Called inside rAF on every scroll/resize with clamped progress in [0, 1] for zero-re-render DOM updates. */
  onProgress?: (progress: number) => void;
}

/**
 * Tracks scroll progress of a sticky section using exact element geometry:
 *   p = (stickyTop - trackRect.top) / (track.offsetHeight - sticky.offsetHeight)
 *
 * Returns discrete `activeIndex` (only triggering React state updates when crossing a boundary)
 * plus a `jumpTo(targetIndex, targetProgress)` helper that locks `activeIndex` during smooth scroll
 * so clicking across multiple steps never flashes intermediate scenes.
 */
export function useStickyScrollTrack({ boundaries, onProgress }: UseStickyScrollTrackOptions) {
  const trackRef = useRef<HTMLDivElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const onProgressRef = useRef(onProgress);
  useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);

  const lockRef = useRef<{ index: number; targetP: number; expiresAt: number } | null>(null);
  const lastIndexRef = useRef(0);

  const getIndexForProgress = useCallback(
    (p: number) => {
      for (let i = 0; i < boundaries.length; i += 1) {
        if (p < boundaries[i]) return i;
      }
      return boundaries.length;
    },
    [boundaries],
  );

  useEffect(() => {
    let rafId = 0;

    const compute = () => {
      rafId = 0;
      const track = trackRef.current;
      const sticky = stickyRef.current;
      if (track == null || sticky == null) return;

      // Skip hidden desktop trees (e.g. mobile or short-viewport fallback where offsetHeight === 0).
      if (track.offsetHeight === 0 || sticky.offsetHeight === 0) return;

      const stickyTopPx = Number.parseFloat(window.getComputedStyle(sticky).top) || 0;
      const trackRect = track.getBoundingClientRect();
      const travel = Math.max(1, track.offsetHeight - sticky.offsetHeight);
      const raw = (stickyTopPx - trackRect.top) / travel;
      const p = Math.max(0, Math.min(1, raw));

      onProgressRef.current?.(p);

      const lock = lockRef.current;
      if (lock != null) {
        const arrived = Math.abs(p - lock.targetP) < 0.025;
        const expired = performance.now() > lock.expiresAt;
        if (!arrived && !expired) return;
        lockRef.current = null;
      }

      const nextIndex = getIndexForProgress(p);
      if (nextIndex !== lastIndexRef.current) {
        lastIndexRef.current = nextIndex;
        setActiveIndex(nextIndex);
      }
    };

    const schedule = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(compute);
    };

    const releaseLockOnManualInput = () => {
      if (lockRef.current != null) {
        lockRef.current = null;
        schedule();
      }
    };

    compute();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    window.addEventListener("wheel", releaseLockOnManualInput, { passive: true });
    window.addEventListener("touchstart", releaseLockOnManualInput, { passive: true });

    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("wheel", releaseLockOnManualInput);
      window.removeEventListener("touchstart", releaseLockOnManualInput);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [getIndexForProgress]);

  const jumpTo = useCallback((targetIndex: number, targetProgress: number) => {
    const track = trackRef.current;
    const sticky = stickyRef.current;
    if (track == null || sticky == null) return;

    const stickyTopPx = Number.parseFloat(window.getComputedStyle(sticky).top) || 0;
    const trackTop = track.getBoundingClientRect().top + window.scrollY;
    const travel = Math.max(1, track.offsetHeight - sticky.offsetHeight);
    const targetY = trackTop - stickyTopPx + targetProgress * travel;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    lastIndexRef.current = targetIndex;
    setActiveIndex(targetIndex);
    onProgressRef.current?.(targetProgress);

    if (!reducedMotion) {
      lockRef.current = {
        index: targetIndex,
        targetP: targetProgress,
        expiresAt: performance.now() + 800,
      };
    }

    window.scrollTo({
      top: Math.max(0, targetY),
      behavior: reducedMotion ? "auto" : "smooth",
    });
  }, []);

  return { trackRef, stickyRef, activeIndex, jumpTo };
}
