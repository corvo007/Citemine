import { useCurrentFrame } from "remotion";
import { DISPLAY, UI } from "./Type";
import { kf, OUT } from "./Motion";

/**
 * A line of text over a UI shot, on a dark frosted pill at the bottom of the frame, between `from` and `to`.
 * `note` is a small second line (a source, or that the recording is sped up).
 */
export function Caption({ text, note, from, to }: { text: string; note?: string; from: number; to: number }) {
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
          padding: "16px 30px 18px",
          borderRadius: 22,
          background: "rgb(20 20 19 / 0.78)",
          backdropFilter: "blur(18px)",
          boxShadow: "0 20px 50px rgb(0 0 0 / 0.25)",
        }}
      >
        <div style={{ fontFamily: DISPLAY, fontSize: 44, fontWeight: 500, color: "#f6f4ef", letterSpacing: -0.4, whiteSpace: "nowrap" }}>
          {text}
        </div>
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
