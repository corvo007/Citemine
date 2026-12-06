import { useCurrentFrame } from "remotion";
import { DISPLAY, DISPLAY_SC, UI } from "./Type";
import { kf, OUT } from "./Motion";

/**
 * A line of text over a UI shot, on a dark frosted pill at the bottom of the frame, between `from` and `to`.
 * `zh` is the same line in Chinese, set smaller beneath it, and `note` a smaller second line still (a source,
 * or that the recording is sped up). The bilingual pair is the structure the 12-05 teardown measured on the
 * films it compares against: the English line about 5% of frame height, the Chinese line about a third of it,
 * both inside a fixed bottom safe area that the camera never moves.
 */
export function Caption({
  text,
  zh,
  note,
  from,
  to,
}: {
  text: string;
  zh?: string;
  note?: string;
  from: number;
  to: number;
}) {
  const frame = useCurrentFrame();
  const p = kf(frame, [from, from + 14, to - 8, to], [0, 1, 1, 0], OUT);
  if (p <= 0) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 64,
        display: "flex",
        justifyContent: "center",
        opacity: p,
        transform: `translateY(${(1 - p) * 16}px)`,
        zIndex: 100,
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 6,
          padding: zh != null || note != null ? "16px 30px 18px" : "13px 28px 15px",
          borderRadius: 999,
          background: "rgb(20 20 19 / 0.78)",
          backdropFilter: "blur(18px)",
          boxShadow: "0 20px 50px rgb(0 0 0 / 0.25)",
        }}
      >
        <div style={{ fontFamily: DISPLAY, fontSize: 44, fontWeight: 500, color: "#f6f4ef", letterSpacing: -0.4, whiteSpace: "nowrap" }}>
          {text}
        </div>
        {zh != null && (
          <div style={{ fontFamily: DISPLAY_SC, fontSize: 24, color: "#ddd9d1", letterSpacing: 1.2, whiteSpace: "nowrap" }}>
            {zh}
          </div>
        )}
        {note != null && <div style={{ fontFamily: UI, fontSize: 19, color: "#b9b6ae", letterSpacing: 0.2 }}>{note}</div>}
      </div>
    </div>
  );
}

/** A small corner tag that the footage is a real recording played faster, shown while `on` is above 0. */
export function SpeedTag({ on, label }: { on: number; label: string }) {
  if (on <= 0) return null;
  return (
    <div
      style={{
        position: "absolute",
        right: 40,
        top: 34,
        padding: "7px 14px",
        borderRadius: 999,
        background: "rgb(20 20 19 / 0.62)",
        color: "#e9e6df",
        fontFamily: UI,
        fontSize: 17,
        fontWeight: 500,
        letterSpacing: 0.3,
        opacity: on,
        zIndex: 100,
      }}
    >
      {label}
    </div>
  );
}

export interface SubtitleCue {
  from: number;
  to: number;
  text: string;
}

/**
 * Option B (bottom-rail single-line subtitle): lives in the dedicated 116 px warm-paper strip
 * below the lifted app window (window bottom sits at y = 956 px when fit = 1.12, centerY = 508).
 * Never overlaps the application UI at z = 1.0, and uses a gentle paper veil when zoomed in.
 */
export function SubtitleRail({ cues }: { cues: SubtitleCue[] }) {
  const frame = useCurrentFrame();
  const active = cues.find((c) => frame >= c.from && frame < c.to);
  if (!active) return null;
  const opacity = kf(frame, [active.from, active.from + 6, active.to - 6, active.to], [0, 1, 1, 0], OUT);
  if (opacity <= 0.01) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 112,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        paddingBottom: 6,
        background: "linear-gradient(to top, #f6f5f1 74%, rgb(246 245 241 / 0.92) 86%, rgb(246 245 241 / 0) 100%)",
        pointerEvents: "none",
        zIndex: 120,
      }}
    >
      <div
        style={{
          fontFamily: UI,
          fontSize: 27,
          fontWeight: 520,
          color: "#1b1b19",
          letterSpacing: -0.15,
          lineHeight: 1.25,
          textAlign: "center",
          maxWidth: 1620,
          padding: "0 48px",
          opacity,
          transform: `translateY(${(1 - opacity) * 5}px)`,
        }}
      >
        {active.text}
      </div>
    </div>
  );
}
