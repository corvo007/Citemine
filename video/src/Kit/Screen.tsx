import type { CSSProperties, ReactNode } from "react";
import { Freeze, OffthreadVideo } from "remotion";
import type { Cam } from "./Motion";
import type { ClipMeta } from "./Clip";
import { T } from "../Tokens";
import { UI } from "./Type";

/** The recordings are 1280 x 800 CSS px captured at 2x. */
export const PAGE_W = 1280;
export const PAGE_H = 800;
/** The window at zoom 1: the page plus a thin title bar, fitting a 1920 x 1080 frame with margin. */
export const FIT = 1.18;
const BAR_H = 30;

/**
 * Places page-space content (the recording, pointer, marks) under a camera: `cam.x/y` is the page point
 * at the frame's center, `cam.z` the zoom on top of FIT. Children are positioned in page CSS px.
 */
export function Camera({
  cam,
  children,
  style,
  width = PAGE_W,
  height = PAGE_H,
  fit = FIT,
  centerY = 540,
}: {
  cam: Cam;
  children: ReactNode;
  style?: CSSProperties;
  width?: number;
  height?: number;
  fit?: number;
  centerY?: number;
}) {
  const s = fit * cam.z;
  return (
    <div style={{ position: "absolute", inset: 0, perspective: 2400, perspectiveOrigin: "50% 50%", overflow: "hidden", ...style }}>
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width,
          height,
          transformOrigin: "0 0",
          transform: `translate(960px, ${centerY}px) rotateX(${cam.rx ?? 0}deg) rotateY(${cam.ry ?? 0}deg) scale(${s}) translate(${-cam.x}px, ${-cam.y}px)`,
          transformStyle: "preserve-3d",
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** The app window: macOS-style title bar above the real page recording, with a soft shadow. */
export function Window({ children, width = PAGE_W, height = PAGE_H }: { children: ReactNode; width?: number; height?: number }) {
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        top: -BAR_H,
        width,
        height: height + BAR_H,
        borderRadius: 12,
        overflow: "hidden",
        background: T.paper,
        fontFamily: UI,
        boxShadow: "0 50px 120px rgb(24 24 23 / 0.22), 0 12px 32px rgb(24 24 23 / 0.10), 0 0 0 1px rgb(24 24 23 / 0.08)",
      }}
    >
      <div
        style={{
          height: BAR_H,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0 14px",
          background: "#f1efea",
          borderBottom: `1px solid ${T.line}`,
        }}
      >
        {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
          <span key={c} style={{ width: 12, height: 12, borderRadius: 6, background: c, boxShadow: "inset 0 0 0 0.5px rgb(0 0 0 / 0.15)" }} />
        ))}
        <span style={{ flex: 1, textAlign: "center", fontSize: 13, color: T.muted, fontWeight: 500, marginRight: 52 }}>
          CiteMine
        </span>
      </div>
      <div style={{ position: "relative", width, height }}>{children}</div>
    </div>
  );
}

/**
 * A recording shown at source frame `srcFrame`. Scenes compute it per output frame, so holds, speed-ups
 * and ramps are one remap (Motion.remapAt) rather than separate playback settings.
 */
export function Recording({ src, srcFrame, opacity = 1 }: { src: string; srcFrame: number; opacity?: number }) {
  return (
    <Freeze frame={Math.max(0, Math.round(srcFrame))}>
      <OffthreadVideo src={src} muted style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity }} />
    </Freeze>
  );
}

/** The macOS arrow pointer, drawn from the recording's pointer log (headless capture draws none). */
export function Pointer({ meta, srcFrame, opacity = 1 }: { meta: ClipMeta; srcFrame: number; opacity?: number }) {
  const i = Math.max(0, Math.min(meta.cursor.length - 1, Math.round(srcFrame)));
  const [x, y] = meta.cursor[i];
  // Pressed for a few frames around each logged press.
  let pressed = false;
  for (let k = Math.max(0, i - 2); k <= Math.min(meta.cursor.length - 1, i + 3); k++) {
    if (meta.cursor[k][2] === 1) pressed = true;
  }
  return <Arrow x={x} y={y} scale={pressed ? 0.86 : 1} opacity={opacity} />;
}

export function Arrow({ x, y, scale = 1, opacity = 1 }: { x: number; y: number; scale?: number; opacity?: number }) {
  return (
    <svg
      width={20}
      height={26}
      viewBox="0 0 20 26"
      style={{
        position: "absolute",
        left: x - 1.5,
        top: y - 1.5,
        opacity,
        transform: `scale(${scale})`,
        transformOrigin: "1.5px 1.5px",
        filter: "drop-shadow(0 1.5px 2px rgb(0 0 0 / 0.3))",
        zIndex: 60,
        overflow: "visible",
      }}
    >
      <path d="M1 1 L1 20.5 L5.8 16.2 L9.2 24.2 L12.6 22.8 L9.3 14.9 L15.8 14.9 Z" fill="#111" stroke="#fff" strokeWidth={1.4} strokeLinejoin="round" />
    </svg>
  );
}
