import type { Rect } from "./Clip";
import { T } from "../Tokens";
import { UI } from "./Type";

// Post-production emphasis drawn over the recording, in page CSS px. None of these exist in the app.

/** A highlighter sweep across a text's line rects, left to right, line after line. */
export function Sweep({ rects, progress, color = T.marker, pad = 3 }: { rects: Rect[]; progress: number; color?: string; pad?: number }) {
  const total = rects.reduce((sum, r) => sum + r.w, 0);
  let before = 0;
  return (
    <>
      {rects.map((r, i) => {
        const p = Math.max(0, Math.min(1, (progress * total - before) / r.w));
        before += r.w;
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: r.x - pad,
              top: r.y - 1,
              width: (r.w + pad * 2) * p,
              height: r.h + 2,
              background: color,
              borderRadius: 3,
              mixBlendMode: "multiply",
            }}
          />
        );
      })}
    </>
  );
}

/** An accent underline and soft fill on a number, the same treatment in the answer and the passage. */
export function NumberMark({ rect, progress }: { rect: Rect; progress: number }) {
  return (
    <div
      style={{
        position: "absolute",
        left: rect.x - 3,
        top: rect.y - 1,
        width: (rect.w + 6) * progress,
        height: rect.h + 2,
        background: "rgb(29 86 216 / 0.13)",
        borderBottom: progress > 0.98 ? `2px solid ${T.accent}` : "none",
        borderRadius: 3,
        mixBlendMode: "multiply",
      }}
    />
  );
}

/** A ring that draws attention to a badge, then fades. */
export function Ring({ rect, progress }: { rect: Rect; progress: number }) {
  if (progress <= 0 || progress >= 1) return null;
  const grow = 1 + progress * 0.6;
  return (
    <div
      style={{
        position: "absolute",
        left: rect.x + rect.w / 2 - ((rect.w + 10) * grow) / 2,
        top: rect.y + rect.h / 2 - ((rect.h + 8) * grow) / 2,
        width: (rect.w + 10) * grow,
        height: (rect.h + 8) * grow,
        border: `2px solid ${T.accent}`,
        borderRadius: 7,
        opacity: (1 - progress) * 0.9,
      }}
    />
  );
}

/**
 * Auday §2.8 leader-line callout: highlights a UI element in page CSS px with a subtle accent border,
 * then extends a crisp hairline + dot out to a floating pill label that never covers the UI text.
 * Must be rendered as a sibling of <Window> inside <Camera> so it isn't clipped by Window's overflow.
 */
export function LeaderCallout({
  target,
  label,
  dx,
  dy,
  progress,
}: {
  target: Rect;
  label: string;
  /** Offset from target center to pill anchor, in page CSS px (negative dx = left, positive = right). */
  dx: number;
  dy: number;
  progress: number;
}) {
  if (progress <= 0.01) return null;
  const isLeft = dx < 0;
  const tx = isLeft ? target.x - 4 : target.x + target.w + 4;
  const ty = target.y + target.h / 2;
  const ex = tx + dx;
  const ey = ty + dy;
  const elbowX = tx + dx * 0.42;
  const lineP = Math.max(0, Math.min(1, progress * 1.4));
  const pillP = Math.max(0, Math.min(1, (progress - 0.25) / 0.75));
  const curElbowX = tx + (elbowX - tx) * Math.min(1, lineP * 2);
  const curElbowY = ty + (ey - ty) * Math.min(1, lineP * 2);
  const seg2 = Math.max(0, (lineP - 0.5) * 2);
  const curEndX = elbowX + (ex - elbowX) * seg2;
  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 80 }}>
      {/* Accent outline around the real UI element */}
      <div
        style={{
          position: "absolute",
          left: target.x - 4,
          top: target.y - 3,
          width: target.w + 8,
          height: target.h + 6,
          borderRadius: 7,
          border: `1.8px solid ${T.accent}`,
          boxShadow: "0 0 0 3px rgb(29 86 216 / 0.10)",
          opacity: Math.min(1, progress * 1.5),
        }}
      />
      {/* Hairline + anchor dot */}
      <svg
        width={1280}
        height={800}
        viewBox="0 0 1280 800"
        style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }}
      >
        <polyline
          points={seg2 > 0 ? `${tx},${ty} ${elbowX},${ey} ${curEndX},${ey}` : `${tx},${ty} ${curElbowX},${curElbowY}`}
          fill="none"
          stroke={T.accent}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.85}
        />
        <circle cx={tx} cy={ty} r={3.5} fill={T.accent} opacity={Math.min(1, progress * 2)} />
      </svg>
      {/* Floating label pill */}
      <div
        style={{
          position: "absolute",
          left: ex,
          top: ey,
          transform: `translate(${isLeft ? "-100%" : "0%"}, -50%) translateY(${(1 - pillP) * 6}px)`,
          opacity: pillP,
          padding: "6px 13px",
          borderRadius: 999,
          background: "#e9e6df",
          border: `1px solid ${T.lineStrong}`,
          color: T.ink,
          fontFamily: UI,
          fontSize: 13.5,
          fontWeight: 600,
          letterSpacing: -0.1,
          whiteSpace: "nowrap",
          boxShadow: "0 8px 20px rgb(24 24 23 / 0.12)",
        }}
      >
        {label}
      </div>
    </div>
  );
}

/**
 * Auday §2.6 single chapter transition: CiteMine's signature royal-blue vertical accent bar sweeps
 * cleanly across the frame between Act 1 (Quick Search) and Act 2 (Deep Research).
 */
export function BrandWipe({ progress }: { progress: number }) {
  if (progress <= 0 || progress >= 1) return null;
  const x = -220 + progress * (1920 + 440);
  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 200, overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          top: -80,
          bottom: -80,
          left: x,
          width: 140,
          transform: "skewX(-8deg)",
          background: `linear-gradient(90deg, transparent 0%, ${T.accent} 42%, #3b82f6 56%, transparent 100%)`,
          opacity: Math.sin(progress * Math.PI) * 0.92,
          filter: "blur(2px)",
        }}
      />
    </div>
  );
}
