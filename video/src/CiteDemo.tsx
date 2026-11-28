import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import {
  AbsoluteFill,
  Easing,
  Img,
  continueRender,
  delayRender,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { MONO, SANS, SERIF, T } from "./Tokens";

// Real content: quick search q-1795498187820-7moa3i (2026-11-24), answer sentence citing evidence 5,
// and evidence 5's stored passage (Schade et al. 2024, J Med Chem, page 1).
// Differs from the app: the yellow sentence mark and the flying numbers are added emphasis (the app shows
// the whole passage unmarked); the panel leaves out the paper abstract the app shows above the passage; the
// hover card leaves out the year and quartile badge on its right (CitationChip.tsx); and text is drawn about
// 1.6x the app's size so it reads at video size.

const EASE = Easing.bezier(0.65, 0, 0.35, 1);
const OUT = Easing.bezier(0.16, 1, 0.3, 1);

/** Piecewise interpolation with the same ease on every segment. */
function kf(frame: number, frames: number[], values: number[], easing = EASE): number {
  return interpolate(frame, frames, values, { easing, extrapolateLeft: "clamp", extrapolateRight: "clamp" });
}

type Box = { x: number; y: number; w: number; h: number };
type Points = { chip: Box; a1806: Box; a15: Box; b1806: Box; b15: Box; sentence: Box };

/** Layout position inside the world, which CSS transforms (camera, slide-ins) do not change. */
function boxWithin(el: HTMLElement, world: HTMLElement): Box {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node != null && node !== world) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

function Sweep({
  progress,
  color,
  children,
  style,
  spanRef,
}: {
  progress: number;
  color: string;
  children: ReactNode;
  style?: CSSProperties;
  spanRef?: RefObject<HTMLSpanElement | null>;
}) {
  return (
    <span
      ref={spanRef}
      style={{
        backgroundImage: `linear-gradient(${color}, ${color})`,
        backgroundRepeat: "no-repeat",
        backgroundPosition: "0 0",
        backgroundSize: `${progress * 100}% 100%`,
        borderRadius: 4,
        ...style,
      }}
    >
      {children}
    </span>
  );
}

function Num({
  progress,
  spanRef,
  children,
}: {
  progress: number;
  spanRef: RefObject<HTMLSpanElement | null>;
  children: ReactNode;
}) {
  return (
    <Sweep
      progress={progress}
      color={T.accentSoft}
      spanRef={spanRef}
      style={{
        padding: "1px 3px",
        margin: "0 -1px",
        color: progress > 0.5 ? T.accentInk : "inherit",
        fontWeight: progress > 0.5 ? 650 : "inherit",
        boxShadow: progress > 0.98 ? `inset 0 -2px 0 ${T.accent}` : "none",
      }}
    >
      {children}
    </Sweep>
  );
}

function Chip({ label, state, chipRef }: { label: string; state: "idle" | "hover" | "current"; chipRef?: RefObject<HTMLSpanElement | null> }) {
  const current = state === "current";
  return (
    <span
      ref={chipRef}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        minWidth: 30,
        height: 28,
        padding: "0 7px",
        margin: "0 4px",
        verticalAlign: "2px",
        borderRadius: 7,
        border: `1.5px solid ${state === "idle" ? "rgb(29 86 216 / 0.28)" : T.accent}`,
        background: current ? T.accent : T.accentSoft,
        color: current ? T.paper : T.accentInk,
        fontFamily: MONO,
        fontSize: 16,
        lineHeight: 1,
        boxShadow: state === "hover" ? "0 0 0 4px rgb(29 86 216 / 0.12)" : "none",
      }}
    >
      {label}
    </span>
  );
}

function Cursor({ x, y, scale, opacity }: { x: number; y: number; scale: number; opacity: number }) {
  return (
    <svg
      width={30}
      height={38}
      viewBox="0 0 20 26"
      style={{ position: "absolute", left: x, top: y, opacity, transform: `scale(${scale})`, transformOrigin: "0 0", zIndex: 50 }}
    >
      <path
        d="M1 1 L1 20.5 L5.8 16.2 L9.2 24.2 L12.6 22.8 L9.3 14.9 L15.8 14.9 Z"
        fill="#111"
        stroke="#fff"
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
    </svg>
  );
}

export const CiteDemo = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const worldRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLSpanElement>(null);
  const a1806 = useRef<HTMLSpanElement>(null);
  const a15 = useRef<HTMLSpanElement>(null);
  const b1806 = useRef<HTMLSpanElement>(null);
  const b15 = useRef<HTMLSpanElement>(null);
  const sentenceRef = useRef<HTMLSpanElement>(null);
  const [pts, setPts] = useState<Points | null>(null);
  const [handle] = useState(() => delayRender("measure layout"));

  useLayoutEffect(() => {
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (cancelled) return;
      const world = worldRef.current;
      const refs = [chipRef, a1806, a15, b1806, b15, sentenceRef].map((r) => r.current);
      if (world == null || refs.some((r) => r == null)) {
        throw new Error("layout refs missing");
      }
      const [chip, x1806, x15, y1806, y15, sentence] = refs.map((el) => boxWithin(el as HTMLElement, world));
      setPts({ chip, a1806: x1806, a15: x15, b1806: y1806, b15: y15, sentence });
      continueRender(handle);
    });
    return () => {
      cancelled = true;
    };
  }, [handle]);

  const chipC = pts ? center(pts.chip) : { x: 700, y: 480 };
  const sentC = pts ? center(pts.sentence) : { x: 1500, y: 620 };

  // ---- Camera: focus point in world coordinates, zoom, and a 3D tilt that settles in the opening.
  const camF = [0, 50, 90, 138, 178, 198, 234, 262, 330];
  const camS = kf(frame, camF, [0.8, 1.0, 1.58, 1.64, 1.12, 1.12, 1.4, 0.82, 0.79]);
  const camX = kf(frame, camF, [640, 640, chipC.x - 150, chipC.x - 130, 1500, 1500, 1500, 960, 960]);
  const camY = kf(frame, camF, [560, 520, chipC.y + 30, chipC.y + 30, 535, 535, sentC.y - 30, 640, 640]);
  const rotX = kf(frame, [0, 64], [24, 0], OUT);
  const rotY = kf(frame, [0, 64], [-28, 0], OUT);
  const stageIn = kf(frame, [0, 18], [0, 1], OUT);

  // ---- Answer: the two numbers are marked before the cursor arrives.
  const markA = kf(frame, [62, 80], [0, 1]);

  // ---- Cursor travels to chip [5], hovers, clicks, then leaves.
  const curX = kf(frame, [52, 96, 150, 176], [chipC.x + 300, chipC.x + 2, chipC.x + 2, chipC.x + 120]);
  const curY = kf(frame, [52, 96, 150, 176], [chipC.y + 230, chipC.y + 4, chipC.y + 4, chipC.y + 120]);
  const curOpacity = kf(frame, [52, 60, 164, 176], [0, 1, 1, 0]);
  const press = frame >= 138 && frame <= 146 ? kf(frame, [138, 141, 146], [1, 0.82, 1]) : 1;
  const ripple = kf(frame, [140, 160], [0, 1], OUT);

  const chipState: "idle" | "hover" | "current" = frame >= 141 ? "current" : frame >= 94 ? "hover" : "idle";

  // ---- Hover preview card (the real CitationChip tooltip), gone on click.
  const previewIn = kf(frame, [100, 110], [0, 1], OUT);
  const previewOut = kf(frame, [140, 146], [1, 0]);
  const previewOpacity = Math.min(previewIn, previewOut);

  // ---- Source panel slides in on click.
  const panelSpring = spring({ frame: frame - 142, fps, config: { damping: 18, stiffness: 120, mass: 0.9 } });
  const panelX = interpolate(panelSpring, [0, 1], [140, 0]);
  const panelOpacity = interpolate(panelSpring, [0, 0.6], [0, 1], { extrapolateRight: "clamp" });

  // ---- The cited sentence is marked, then its numbers.
  const markSentence = kf(frame, [198, 228], [0, 1], Easing.inOut(Easing.quad));

  // ---- The answer's numbers lift off and land on the same numbers in the paper.
  const FLY = [
    { key: "15%", start: 248, from: pts?.a15, to: pts?.b15 },
    { key: "1806", start: 256, from: pts?.a1806, to: pts?.b1806 },
  ];
  const flyP = (start: number) => kf(frame, [start, start + 28], [0, 1], Easing.inOut(Easing.cubic));
  const landed = (start: number) => kf(frame, [start + 26, start + 32], [0, 1]);

  // ---- Closing line.
  const tagIn = kf(frame, [286, 304], [0, 1], OUT);

  const worldTransform = `translate(960px, 540px) scale(${camS}) translate(${-camX}px, ${-camY}px)`;

  return (
    <AbsoluteFill style={{ background: T.paper, fontFamily: SANS, color: T.ink, overflow: "hidden" }}>
      <AbsoluteFill style={{ perspective: 2200, perspectiveOrigin: "50% 45%" }}>
        <AbsoluteFill
          style={{
            transform: `rotateX(${rotX}deg) rotateY(${rotY}deg)`,
            transformStyle: "preserve-3d",
            opacity: stageIn,
          }}
        >
          <div
            ref={worldRef}
            style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080, transformOrigin: "0 0", transform: worldTransform }}
          >
            {/* Faint dot grid, so camera moves read as motion. */}
            <div
              style={{
                position: "absolute",
                left: -1600,
                top: -1200,
                width: 5120,
                height: 3480,
                backgroundImage: `radial-gradient(${T.lineStrong} 1.1px, transparent 1.3px)`,
                backgroundSize: "28px 28px",
                opacity: 0.55,
              }}
            />

            {/* ---------------- Answer card ---------------- */}
            <div
              style={{
                position: "absolute",
                left: 120,
                top: 150,
                width: 1000,
                height: 560,
                background: T.surface,
                border: `1px solid ${T.line}`,
                borderRadius: 22,
                boxShadow: T.shadowStage,
                padding: "48px 56px",
                boxSizing: "border-box",
                overflow: "hidden",
              }}
            >
              <div style={{ fontFamily: SERIF, fontSize: 34, fontWeight: 600, letterSpacing: 0.2, lineHeight: 1.35 }}>
                口服 PROTAC 生物利用度及 ARV-110、ARV-471 暴露数据
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 14, fontSize: 17, color: T.muted }}>
                <span style={{ background: T.surface2, color: T.ink2, borderRadius: 6, padding: "3px 10px" }}>混合</span>
                <span>55 段证据 · 36 篇论文 · 1m 23s</span>
              </div>
              <div style={{ height: 1, background: T.line, margin: "26px 0 24px" }} />
              <p style={{ margin: 0, fontSize: 23, lineHeight: 2.0, color: T.ink }}>
                口服 PROTAC 的生物利用度总体偏低且高度依赖化合物结构：在{" "}
                <Num progress={markA} spanRef={a1806}>
                  1806
                </Num>{" "}
                个经大鼠评价的 PROTAC 中，仅{" "}
                <Num progress={markA} spanRef={a15}>
                  15%
                </Num>{" "}
                达到 F≥25%
                <Chip label="5" state={chipState} chipRef={chipRef} />
                ；在 55 个已报道的 PROTAC 中，有 20 个在啮齿类动物中的 F≤5%，但 CRBN 类 PROTAC
                的口服生物利用度可高达 89%，其中相当一部分落在 20–40% 区间
                <Chip label="16" state="idle" />
                ；AstraZeneca 的内部项目显示，约三分之一可实现 &gt;30% 的小鼠口服生物利用度，而传统小分子约为三分之二
                <Chip label="11" state="idle" />。
              </p>
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: 110,
                  background: `linear-gradient(rgba(255,255,255,0), ${T.surface})`,
                }}
              />
            </div>

            {/* ---------------- Hover preview card ---------------- */}
            {previewOpacity > 0.001 && (
              <div
                style={{
                  position: "absolute",
                  left: chipC.x - 210,
                  top: (pts?.chip.y ?? 460) - 14,
                  width: 420,
                  transform: `translateY(-100%) translateY(${(1 - previewIn) * 10}px)`,
                  opacity: previewOpacity,
                  background: T.surface,
                  border: `1px solid ${T.line}`,
                  borderRadius: 16,
                  boxShadow: T.shadowFloat,
                  padding: 16,
                  boxSizing: "border-box",
                  zIndex: 40,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    borderBottom: `1px solid ${T.line}`,
                    paddingBottom: 8,
                    fontSize: 16,
                  }}
                >
                  <span style={{ fontWeight: 650, color: T.accentInk }}>[5] Schade 2024</span>
                </div>
                <div style={{ marginTop: 8, fontSize: 16, fontWeight: 550, lineHeight: 1.35 }}>
                  Structural and Physicochemical Features of Oral PROTACs.
                </div>
                <div style={{ marginTop: 4, fontSize: 14, fontStyle: "italic", color: T.muted }}>Journal of medicinal chemistry</div>
                <div style={{ marginTop: 10, background: "rgb(239 236 230 / 0.8)", borderRadius: 9, padding: "8px 10px" }}>
                  <div
                    style={{
                      fontSize: 14,
                      lineHeight: 1.6,
                      color: T.ink2,
                      display: "-webkit-box",
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}
                  >
                    "Proteolysis Targeting Chimeras (PROTACs) are a newly emerging medicinal modality, leading examples of
                    which are now progressing in clinical trials. They are synthetic small molecules of ∼550 to 1600 Da"
                  </div>
                </div>
                <div style={{ marginTop: 12, fontSize: 15, fontWeight: 650, color: T.accent }}>查看原文 →</div>
              </div>
            )}

            {/* ---------------- Source panel ---------------- */}
            <div
              style={{
                position: "absolute",
                left: 1180,
                top: 80,
                width: 640,
                height: 930,
                background: T.surface,
                border: `1px solid ${T.line}`,
                borderRadius: 22,
                boxShadow: T.shadowStage,
                padding: "34px 40px",
                boxSizing: "border-box",
                overflow: "hidden",
                transform: `translateX(${panelX}px)`,
                opacity: panelOpacity,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
                <div style={{ fontSize: 21, fontWeight: 650, lineHeight: 1.45 }}>
                  Structural and Physicochemical Features of Oral PROTACs.
                </div>
                <div style={{ fontSize: 22, color: T.faint, lineHeight: 1 }}>×</div>
              </div>
              <div style={{ marginTop: 14, fontSize: 16, lineHeight: 1.6, color: T.ink2 }}>
                Markus Schade, James S. Scott 等 12 人
              </div>
              <div style={{ fontSize: 14, color: T.muted, marginTop: 2 }}>Journal of medicinal chemistry · 2024</div>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                {[
                  { text: "[5]", mono: true, accent: false },
                  { text: "第 1 页", mono: false, accent: false },
                  { text: "DOI", mono: false, accent: true },
                ].map((b) => (
                  <span
                    key={b.text}
                    style={{
                      fontFamily: b.mono ? MONO : SANS,
                      fontSize: 14,
                      padding: "3px 9px",
                      borderRadius: 6,
                      background: b.accent ? T.accentSoft : T.surface2,
                      color: b.accent ? T.accentInk : T.ink2,
                      fontWeight: b.accent ? 600 : 500,
                    }}
                  >
                    {b.text}
                  </span>
                ))}
              </div>

              <div style={{ marginTop: 26, fontSize: 13, letterSpacing: 1.2, color: T.faint, fontWeight: 600 }}>引用段落</div>
              <div
                style={{
                  marginTop: 10,
                  border: `1px solid ${T.line}`,
                  borderRadius: 12,
                  padding: "18px 22px",
                  fontSize: 16.5,
                  lineHeight: 1.72,
                  color: T.ink2,
                }}
              >
                Proteolysis Targeting Chimeras (PROTACs) are a newly emerging medicinal modality, leading examples of which
                are now progressing in clinical trials.¹,² They are synthetic small molecules of ∼550 to 1600 Da that
                facilitate the proteasomal degradation of target proteins in cells by binding to both their target protein
                and an E3 ligase and inducing proximity.³ Peer-reviewed reports about their absorption and distribution
                properties in higher preclinical species and man are lacking, leaving a knowledge gap for the medicinal
                chemistry design of PROTACs. Achieving good oral bioavailability and sufficient target engagement is
                particularly challenging in the so-called beyond-Rule-of-5 (bRo5) space above 500 Da, as exemplified by
                the rapamcyin and cyclosporin class of medicines with human oral bioavailabilities typically below
                25%.⁴⁻⁶ Accordingly, reported PROTAC oral bioavailabilities are usually low in rodent models,⁶⁻⁸ with few
                exceptions that utilize high oral doses of 30 mg/kg or more to overcome low exposure at doses of 1
                mg/kg.⁹⁻¹²{" "}
                <Sweep progress={markSentence} color={T.marker} spanRef={sentenceRef} style={{ color: T.ink }}>
                  A seminal statistical analysis found rat oral bioavailabilities of ≥25% for only{" "}
                  <Num progress={landed(248)} spanRef={b15}>
                    15%
                  </Num>{" "}
                  of the{" "}
                  <Num progress={landed(256)} spanRef={b1806}>
                    1806
                  </Num>{" "}
                  PROTACs synthesized and studied at oral doses up to 30 mg/kg.¹³
                </Sweep>
                <div style={{ height: 14 }} />
                Notable exemplars with disclosed chemical structure and high oral bioavailabilities of 38%, 51% and 53% in
                mice are the cereblon E3 ligase (CRBN)-binding, androgen receptor degraders ARV-110, ARD-2585 and
                ARD-2051, respectively.¹⁴⁻¹⁶
              </div>
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: 56,
                  background: `linear-gradient(rgba(255,255,255,0), ${T.surface})`,
                }}
              />
            </div>

            {/* ---------------- Threads, click ripple, cursor ---------------- */}
            {pts != null && (
              <svg width={1920} height={1080} style={{ position: "absolute", left: 0, top: 0, overflow: "visible", zIndex: 45 }}>
                {FLY.map(({ key, start, from, to }) => {
                  if (from == null || to == null) return null;
                  const p = flyP(start);
                  const fade = kf(frame, [start + 30, start + 46], [1, 0]);
                  if (p <= 0 || fade <= 0) return null;
                  const a = center(from);
                  const b = center(to);
                  const c = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - 230 };
                  return (
                    <path
                      key={key}
                      d={`M ${a.x} ${a.y} Q ${c.x} ${c.y} ${b.x} ${b.y}`}
                      pathLength={1}
                      fill="none"
                      stroke={T.accent}
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeDasharray={1}
                      strokeDashoffset={1 - p}
                      opacity={0.3 * fade}
                    />
                  );
                })}
                {FLY.map(({ key, start, to }) => {
                  if (to == null) return null;
                  const r = kf(frame, [start + 27, start + 44], [0, 1], OUT);
                  if (r <= 0 || r >= 1) return null;
                  const b = center(to);
                  return (
                    <rect
                      key={key}
                      x={b.x - (to.w / 2) * (1 + r * 0.9)}
                      y={b.y - (to.h / 2) * (1 + r * 1.4)}
                      width={to.w * (1 + r * 0.9)}
                      height={to.h * (1 + r * 1.4)}
                      rx={8}
                      fill="none"
                      stroke={T.accent}
                      strokeWidth={2.5}
                      opacity={(1 - r) * 0.7}
                    />
                  );
                })}
                {ripple > 0 && ripple < 1 && (
                  <circle cx={chipC.x} cy={chipC.y} r={8 + ripple * 46} fill="none" stroke={T.accent} strokeWidth={3} opacity={(1 - ripple) * 0.5} />
                )}
              </svg>
            )}
            {FLY.map(({ key, start, from, to }) => {
              if (from == null || to == null) return null;
              const p = flyP(start);
              if (p <= 0 || p >= 1) return null;
              const a = center(from);
              const b = center(to);
              const c = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - 230 };
              const x = (1 - p) * (1 - p) * a.x + 2 * (1 - p) * p * c.x + p * p * b.x;
              const y = (1 - p) * (1 - p) * a.y + 2 * (1 - p) * p * c.y + p * p * b.y;
              const scale = interpolate(p, [0, 1], [1, 16.5 / 23]) * (1 + 0.35 * Math.sin(Math.PI * p));
              return (
                <div
                  key={key}
                  style={{
                    position: "absolute",
                    left: x,
                    top: y,
                    transform: `translate(-50%, -50%) scale(${scale})`,
                    zIndex: 48,
                    fontSize: 23,
                    fontWeight: 650,
                    lineHeight: 1.3,
                    padding: "1px 6px",
                    borderRadius: 6,
                    background: T.accentSoft,
                    color: T.accentInk,
                    boxShadow: `inset 0 -2px 0 ${T.accent}, ${T.shadowFloat}`,
                    whiteSpace: "nowrap",
                  }}
                >
                  {key}
                </div>
              );
            })}
            <Cursor x={curX} y={curY} scale={press} opacity={curOpacity} />
          </div>
        </AbsoluteFill>
      </AbsoluteFill>

      {/* Soft vignette in screen space. */}
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 60%, rgba(24,24,23,0.07) 100%)" }} />

      {/* ---------------- Closing line ---------------- */}
      <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: 70, opacity: tagIn }}>
        <div
          style={{
            transform: `translateY(${(1 - tagIn) * 18}px)`,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 18,
          }}
        >
          <div style={{ fontFamily: SERIF, fontSize: 60, fontWeight: 600, color: T.ink, letterSpacing: 1 }}>
            每个数字，都能点回原文
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Img src={staticFile("logo.svg")} style={{ width: 38, height: 38 }} />
            <span style={{ fontSize: 28, fontWeight: 650, letterSpacing: 0.3 }}>CiteMine</span>
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
