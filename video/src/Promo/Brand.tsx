import { AbsoluteFill, useCurrentFrame } from "remotion";
import notesMp4 from "../../assets/clips/notes.mp4";
import { Backdrop, DISPLAY, UI } from "../Kit/Type";
import { Camera, Recording, Window } from "../Kit/Screen";
import { kf, OUT } from "../Kit/Motion";
import { NOTES_HANDOFF_SRC } from "./Notes";
import { T } from "../Tokens";
import { BRAND_FRAMES, STAGE_CENTER_Y, STAGE_FIT } from "./Subtitles";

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

const PILLS = [
  { title: "Zotero sync & write-back", sub: "Import · Sync · .docx / BibTeX", from: 8 },
  { title: "Campus paywalled full text", sub: "Edge & Chrome · EZproxy", from: 46 },
  { title: "Uncapped BYOK", sub: "Your own API keys or local vLLM", from: 92 },
  { title: "22 MCP tools", sub: "Claude Code · Cursor · Codex", from: 134 },
];

const STAGE_CAM = { x: 110, y: 400, z: 0.90, ry: -11, rx: 3 };

/**
 * Closing CTA (15.2 s): live CiteMine window rests completely still on the right side of the stage
 * (zero camera drift), while the left column reveals the brand lockup, 4 ecosystem capabilities
 * synced to voiceover, tagline, and Download Desktop CTA — with 112 px reserved for the subtitle rail.
 */
export function Brand() {
  const frame = useCurrentFrame();
  const inFade = kf(frame, [0, 12], [0, 1], OUT);
  const lockIn = kf(frame, [4, 22], [0, 1], OUT);
  const ctaIn = kf(frame, [190, 214], [0, 1], OUT);
  const endFade = kf(frame, [BRAND_FRAMES - 22, BRAND_FRAMES], [1, 0]);

  return (
    <AbsoluteFill style={{ opacity: inFade * endFade }}>
      <Backdrop />

      {/* Live CiteMine window resting completely still on the right side of the stage */}
      <Camera cam={STAGE_CAM} fit={STAGE_FIT} centerY={STAGE_CENTER_Y}>
        <Window>
          <Recording src={notesMp4} srcFrame={NOTES_HANDOFF_SRC} />
        </Window>
      </Camera>

      {/* Soft paper veil over the left 62% so typography reads with crisp contrast */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "linear-gradient(90deg, #f6f5f1 0%, #f6f5f1 54%, rgb(246 245 241 / 0.88) 65%, rgb(246 245 241 / 0.14) 83%, transparent 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Left column: Lockup + 4 ecosystem cards + Tagline & Download CTA */}
      <AbsoluteFill
        style={{
          justifyContent: "center",
          paddingLeft: 116,
          paddingBottom: 96,
          width: 1120,
          gap: 24,
        }}
      >
        {/* Brand lockup */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 12,
            opacity: lockIn,
            transform: `translateY(${(1 - lockIn) * 16}px)`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            <LogoMark size={78} />
            <div style={{ fontFamily: UI, fontSize: 78, fontWeight: 680, letterSpacing: -2.2, color: T.ink }}>
              CiteMine
            </div>
          </div>
          <div style={{ fontFamily: DISPLAY, fontSize: 34, color: T.ink2, letterSpacing: -0.4 }}>
            Trace every sentence to its <span style={{ color: T.accentInk, fontStyle: "italic" }}>source.</span>
          </div>
        </div>

        {/* 2x2 ecosystem cards entering in sync with vo-brand */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, 430px)",
            gap: 14,
            marginTop: 6,
          }}
        >
          {PILLS.map((pill) => {
            const p = kf(frame, [pill.from, pill.from + 18], [0, 1], OUT);
            return (
              <div
                key={pill.title}
                style={{
                  opacity: p,
                  transform: `translateY(${(1 - p) * 14}px)`,
                  background: "rgb(255 255 255 / 0.94)",
                  border: `1px solid ${T.line}`,
                  borderRadius: 14,
                  padding: "14px 18px",
                  boxShadow: "0 8px 24px rgb(24 24 23 / 0.04)",
                }}
              >
                <div style={{ fontFamily: UI, fontSize: 20, fontWeight: 650, color: T.ink, letterSpacing: -0.2 }}>
                  {pill.title}
                </div>
                <div style={{ marginTop: 4, fontFamily: UI, fontSize: 15.5, color: T.muted, fontWeight: 500 }}>
                  {pill.sub}
                </div>
              </div>
            );
          })}
        </div>

        {/* Download CTA + Open Source metadata */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-start",
            gap: 12,
            marginTop: 8,
            opacity: ctaIn,
            transform: `translateY(${(1 - ctaIn) * 14}px)`,
          }}
        >
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 14,
              padding: "14px 30px",
              borderRadius: 999,
              background: T.accent,
              color: "#ffffff",
              fontFamily: UI,
              fontSize: 22,
              fontWeight: 600,
              letterSpacing: -0.2,
              boxShadow: "0 14px 36px rgb(37 99 235 / 0.24)",
            }}
          >
            <span>Download Desktop</span>
            <span style={{ opacity: 0.7 }}>·</span>
            <span style={{ fontWeight: 500, fontSize: 19 }}>macOS · Windows · Linux</span>
          </div>
          <div
            style={{
              display: "flex",
              gap: 12,
              alignItems: "center",
              fontFamily: UI,
              fontSize: 18.5,
              fontWeight: 500,
              color: T.muted,
            }}
          >
            <span>AGPL-3.0 Open Source</span>
            <span style={{ color: T.faint }}>·</span>
            <span style={{ color: T.accentInk, fontWeight: 600 }}>github.com/corvo007/Citemine</span>
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
