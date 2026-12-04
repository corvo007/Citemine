import type { Rect } from "./Clip";
import { T } from "../Tokens";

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
