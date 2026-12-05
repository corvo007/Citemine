import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, continueRender, delayRender, useCurrentFrame } from "remotion";
import inter from "../../assets/fonts/Inter.woff2";
import serif from "../../assets/fonts/SourceSerif4.woff2";
import serifItalic from "../../assets/fonts/SourceSerif4-Italic.woff2";
import displaySc from "../../assets/fonts/DisplaySC.woff2";
import { kf, OUT } from "./Motion";
import { T } from "../Tokens";

// Inter and Source Serif 4 (OFL), the faces the site and the app name first, bundled so every render
// matches; frames wait until they are loaded.
const fontsReady = delayRender("fonts");
void Promise.all([
  new FontFace("Inter", `url(${inter})`, { weight: "100 900" }).load(),
  new FontFace("Source Serif 4", `url(${serif})`, { weight: "200 900" }).load(),
  new FontFace("Source Serif 4", `url(${serifItalic})`, { weight: "200 900", style: "italic" }).load(),
  // Noto Serif SC cut down to the characters the Chinese captions use (capture/SubsetFont.mjs).
  new FontFace("Display SC", `url(${displaySc})`, { weight: "500" }).load(),
]).then((faces) => {
  for (const face of faces) document.fonts.add(face);
  continueRender(fontsReady);
});

export const DISPLAY = '"Source Serif 4", Georgia, serif';
export const UI = 'Inter, -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
export const DISPLAY_SC = '"Display SC", "Source Serif 4", "Songti SC", serif';

/** Warm paper with a faint vignette and grain-free radial light, the ground every scene sits on. */
export function Backdrop({ tone = "paper" }: { tone?: "paper" | "ink" }) {
  const dark = tone === "ink";
  return (
    <AbsoluteFill
      style={{
        background: dark
          ? "radial-gradient(ellipse 120% 90% at 50% 40%, #1d1f23 0%, #121315 60%, #0c0d0e 100%)"
          : `radial-gradient(ellipse 110% 85% at 50% 38%, #fbfaf7 0%, ${T.paper} 55%, #ebe8e0 100%)`,
      }}
    />
  );
}

/**
 * One statement, revealed word by word (each word rises from a soft blur, about 5 words a second).
 * Words wrapped in *asterisks* are set in serif italic in the accent ink: one emphasis per card.
 */
export function Statement({
  text,
  start = 0,
  size = 84,
  color = T.ink,
  accent = T.accentInk,
  align = "center",
  perWord = 5,
  enter = 14,
  style,
}: {
  text: string;
  start?: number;
  size?: number;
  color?: string;
  accent?: string;
  align?: "center" | "left";
  perWord?: number;
  /** Frames a word takes to arrive; the first word of the film needs to be there at frame 0. */
  enter?: number;
  style?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  const lines = text.split("\n");
  let index = 0;
  return (
    <div
      style={{
        fontFamily: DISPLAY,
        fontSize: size,
        fontWeight: 500,
        lineHeight: 1.12,
        letterSpacing: -0.012 * size,
        color,
        textAlign: align,
        ...style,
      }}
    >
      {lines.map((line, li) => (
        <div key={li} style={{ whiteSpace: "nowrap" }}>
          {line.split(" ").map((word, wi) => {
            const at = start + index * perWord;
            index++;
            const p = kf(frame, [at, at + enter], [0, 1], OUT);
            const em = word.startsWith("*");
            const clean = word.replace(/\*/g, "");
            return (
              <span key={wi} style={{ display: "inline-block", marginRight: "0.24em" }}>
                <span
                  style={{
                    display: "inline-block",
                    opacity: p,
                    filter: `blur(${(1 - p) * 10}px)`,
                    transform: `translateY(${(1 - p) * 0.22}em)`,
                    fontStyle: em ? "italic" : "normal",
                    color: em ? accent : color,
                  }}
                >
                  {clean}
                </span>
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Small uppercase label above a statement. */
export function Eyebrow({ children, opacity = 1, color = T.muted }: { children: ReactNode; opacity?: number; color?: string }) {
  return (
    <div
      style={{
        fontFamily: UI,
        fontSize: 22,
        fontWeight: 600,
        letterSpacing: 4,
        textTransform: "uppercase",
        color,
        opacity,
      }}
    >
      {children}
    </div>
  );
}

/** A full-frame text card: centered statement over the backdrop, fading out at `out`. */
export function Card({
  text,
  eyebrow,
  out,
  size = 92,
  tone = "paper",
}: {
  text: string;
  eyebrow?: string;
  out: number;
  size?: number;
  tone?: "paper" | "ink";
}) {
  const frame = useCurrentFrame();
  const fade = kf(frame, [out - 8, out], [1, 0]);
  const dark = tone === "ink";
  return (
    <AbsoluteFill>
      <Backdrop tone={tone} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: fade, gap: 30 }}>
        {eyebrow != null && <Eyebrow opacity={kf(frame, [0, 12], [0, 1])} color={dark ? "#8f8c85" : T.muted}>{eyebrow}</Eyebrow>}
        <Statement text={text} start={4} size={size} color={dark ? "#f3f1ec" : T.ink} accent={dark ? "#8fb2ff" : T.accentInk} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
