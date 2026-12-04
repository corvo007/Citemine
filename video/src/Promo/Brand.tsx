import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Backdrop, DISPLAY, Statement, UI } from "../Kit/Type";
import { kf, OUT } from "../Kit/Motion";
import { T } from "../Tokens";

/** The app's mark (frontend/src/Components/Brand.tsx LogoMark), in the light theme's ink, paper and accent. */
export function LogoMark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48">
      <rect width="48" height="48" rx="11" fill={T.ink} />
      <path d="M14 14h20v5H20v10h12v5H14z" fill={T.paper} />
      <path d="M31 19h5v15h-5z" fill={T.accent} />
    </svg>
  );
}

/**
 * Closing: the site's and README's tagline ("Trace every sentence to its source."), then the lockup with
 * what it is and where to get it. The last seconds stay calm and
 * leave the right half free for YouTube end-screen elements.
 */
export function Brand({ frames }: { frames: number }) {
  const frame = useCurrentFrame();
  const tagOut = kf(frame, [96, 112], [1, 0]);
  const mark = kf(frame, [108, 132], [0, 1], OUT);
  const word = kf(frame, [118, 140], [0, 1], OUT);
  const meta = kf(frame, [134, 156], [0, 1], OUT);
  const url = kf(frame, [146, 168], [0, 1], OUT);
  const fade = kf(frame, [frames - 24, frames], [1, 0]);
  return (
    <AbsoluteFill style={{ opacity: fade }}>
      <Backdrop />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: tagOut }}>
        <Statement text={"Trace every sentence\nto its *source.*"} start={4} size={104} />
      </AbsoluteFill>
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 34 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 26 }}>
          <div style={{ opacity: mark, transform: `scale(${0.86 + 0.14 * mark})` }}>
            <LogoMark size={104} />
          </div>
          <div
            style={{
              fontFamily: UI,
              fontSize: 96,
              fontWeight: 650,
              letterSpacing: -2.4,
              color: T.ink,
              opacity: word,
              transform: `translateX(${(1 - word) * -18}px)`,
            }}
          >
            CiteMine
          </div>
        </div>
        <div style={{ fontFamily: DISPLAY, fontSize: 38, color: T.ink2, opacity: meta, transform: `translateY(${(1 - meta) * 12}px)` }}>
          Literature search and Deep Research, cited to the passage.
        </div>
        <div
          style={{
            display: "flex",
            gap: 14,
            alignItems: "center",
            fontFamily: UI,
            fontSize: 24,
            fontWeight: 500,
            color: T.muted,
            opacity: url,
            transform: `translateY(${(1 - url) * 12}px)`,
          }}
        >
          <span>Open source · AGPL-3.0</span>
          <span style={{ color: T.faint }}>·</span>
          <span>macOS · Windows · Linux</span>
          <span style={{ color: T.faint }}>·</span>
          <span style={{ color: T.accentInk, fontWeight: 600 }}>github.com/corvo007/Citemine</span>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
