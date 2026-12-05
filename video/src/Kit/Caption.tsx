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
