import { Easing, interpolate } from "remotion";

export const EASE = Easing.bezier(0.65, 0, 0.35, 1);
/** Fast start, long settle: the curve the launch films use for camera moves. */
export const OUT = Easing.bezier(0.16, 1, 0.3, 1);

/** Piecewise interpolation with the same ease on every segment, clamped at both ends. */
export function kf(frame: number, frames: number[], values: number[], easing = EASE): number {
  return interpolate(frame, frames, values, { easing, extrapolateLeft: "clamp", extrapolateRight: "clamp" });
}

/** Linear piecewise map from output frame to source frame: [[out, src], ...], held past both ends. */
export function remapAt(frame: number, keys: Array<[number, number]>): number {
  return interpolate(
    frame,
    keys.map((k) => k[0]),
    keys.map((k) => k[1]),
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
}

/** Camera focus in page CSS px, zoom relative to the whole window fitting the frame, and 3D tilt. */
export type Cam = { x: number; y: number; z: number; rx?: number; ry?: number };
export type CamKey = Cam & { f: number };

/** Camera at a frame: eased between keys, so every move starts and settles smoothly. */
export function camAt(frame: number, keys: CamKey[], easing = EASE): Cam {
  const fs = keys.map((k) => k.f);
  const pick = (get: (k: CamKey) => number) => kf(frame, fs, keys.map(get), easing);
  return {
    x: pick((k) => k.x),
    y: pick((k) => k.y),
    z: pick((k) => k.z),
    rx: pick((k) => k.rx ?? 0),
    ry: pick((k) => k.ry ?? 0),
  };
}

/**
 * Music grid of "New Bass 01" (126 BPM, measured in assets/audio/SOURCES.md): the track's bar n starts at
 * 0.058 s + n x 1.9045 s. The film starts the track at its bar 9 (15.29 s, 4 bars before the main drop), so
 * film bar m is track bar m + 8: the drop lands on film bar 4 (7.6 s), the high layer on 16 (30.5 s), the
 * second lift on 20 (38.1 s), and the outro settles cleanly by bar 32 (61.0 s).
 */
export const FPS = 30;
export const BAR = 1.9045 * FPS;
export const MUSIC_TRIM = 459;
export const bar = (m: number) => Math.round(0.3 + m * BAR);
export const beat = (m: number) => Math.round(0.3 + (m * BAR) / 4);
