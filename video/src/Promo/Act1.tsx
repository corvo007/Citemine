import { AbsoluteFill, useCurrentFrame } from "remotion";
import searchMp4 from "../../assets/clips/search.mp4";
import verifyMp4 from "../../assets/clips/verify.mp4";
import { clips, measured } from "../Kit/Clip";
import { camAt, kf, OUT, remapAt } from "../Kit/Motion";
import { Camera, Pointer, Recording, Window } from "../Kit/Screen";
import { NumberMark, Sweep } from "../Kit/Marks";
import { Backdrop, DISPLAY, Eyebrow, Statement, UI } from "../Kit/Type";
import { T } from "../Tokens";
import { ACT1_FRAMES, STAGE_CENTER_Y, STAGE_FIT } from "./Subtitles";

// Act 1 (0.0-19.6 s): Locked anti-dizzy Pilot sequence (Hook -> Full-text Search -> Page 1 verification).
// Zero zoom reversals: exact static z = 1.0 across Search + Click [3] + Abstract check, then ONE single
// gentle 1.2 s ease-out push (1.0 -> 1.52) to Page 1 passage, followed by a locked reading hold.

const V = clips.verify;
const SENTENCE = measured(
  V,
  "passage",
  "A seminal statistical analysis found rat oral bioavailabilities of ≥25% for only 15% of the 1806 PROTACs synthesized and studied at oral doses up to 30 mg/kg.",
);
const SRC_15 = measured(V, "passage", "15%", 2)[0];
const SRC_1806 = measured(V, "passage", "1806", 2)[0];

export const ACT1_SEARCH_FROM = 108;
export const ACT1_VERIFY_FROM = 274;

const SEARCH_REMAP: Array<[number, number]> = [
  [0, 74],
  [44, 265],
  [66, 414],
  [124, 1000],
  [ACT1_VERIFY_FROM - ACT1_SEARCH_FROM, 1207],
];

const VERIFY_REMAP: Array<[number, number]> = [
  [0, 60],
  [26, 110],
  [46, 201],
  [68, 314],
  [88, 390],
  [120, 440],
  [152, 562],
  [ACT1_FRAMES - ACT1_VERIFY_FROM, 562],
];

function HookCard() {
  const frame = useCurrentFrame();
  const abstractIn = kf(frame, [26, 44], [0, 1], OUT);
  const strike = kf(frame, [52, 74], [0, 1]);
  const lift = kf(frame, [20, 40], [0, -84], OUT);
  const outFade = kf(frame, [ACT1_SEARCH_FROM - 10, ACT1_SEARCH_FROM], [1, 0]);
  return (
    <AbsoluteFill style={{ opacity: outFade }}>
      <Backdrop />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16, transform: `translateY(${lift}px)` }}>
          <Eyebrow opacity={1}>CiteMine</Eyebrow>
          <Statement text={"The data you need\nis rarely in the *abstract.*"} start={-21} size={92} enter={11} />
        </div>
        <div
          style={{
            position: "absolute",
            top: 610,
            width: 980,
            opacity: abstractIn,
            transform: `translateY(${(1 - abstractIn) * 20}px)`,
            fontFamily: UI,
          }}
        >
          <div style={{ fontSize: 16, letterSpacing: 2.2, fontWeight: 650, color: T.faint, textTransform: "uppercase" }}>
            Abstract · Schade et al. 2024, J Med Chem
          </div>
          <div style={{ marginTop: 12, fontFamily: DISPLAY, fontSize: 25, lineHeight: 1.48, color: T.ink2 }}>
            “…we report the in vivo pharmacokinetic properties in mouse, rat, and dog of four clinical oral PROTACs
            and compare with an internally derived data set…”
          </div>
          <div style={{ marginTop: 16, display: "flex", gap: 14, fontSize: 20, fontWeight: 600 }}>
            {["1,806 PROTACs", "only 15% with rat F ≥ 25%"].map((t) => (
              <span
                key={t}
                style={{
                  position: "relative",
                  padding: "4px 12px",
                  borderRadius: 8,
                  color: T.danger,
                  background: "rgb(192 54 44 / 0.07)",
                }}
              >
                {t}
                <span
                  style={{
                    position: "absolute",
                    left: 8,
                    top: "52%",
                    height: 2.5,
                    width: `calc(${strike} * (100% - 16px))`,
                    background: T.danger,
                    borderRadius: 2,
                  }}
                />
              </span>
            ))}
            <span style={{ alignSelf: "center", color: T.faint, fontWeight: 500, opacity: strike }}>missing from abstract</span>
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

export function Act1() {
  const frame = useCurrentFrame();
  const isVerify = frame >= ACT1_VERIFY_FROM;
  const searchLocal = Math.max(0, frame - ACT1_SEARCH_FROM);
  const verifyLocal = Math.max(0, frame - ACT1_VERIFY_FROM);

  const cam = camAt(
    frame,
    [
      { f: 0, x: 640, y: 400, z: 1.0 },
      { f: 422, x: 640, y: 400, z: 1.0 },
      { f: 458, x: 955, y: 455, z: 1.52 },
      { f: ACT1_FRAMES, x: 955, y: 455, z: 1.52 },
    ],
    OUT,
  );

  const winIn = kf(frame, [ACT1_SEARCH_FROM, ACT1_SEARCH_FROM + 10], [0, 1], OUT);
  const searchSrc = remapAt(searchLocal, SEARCH_REMAP);
  const verifySrc = remapAt(verifyLocal, VERIFY_REMAP);

  const sweep = kf(frame, [462, 492], [0, 1]);
  const numMark = kf(frame, [490, 504], [0, 1]);

  return (
    <AbsoluteFill>
      {frame < ACT1_SEARCH_FROM + 4 && <HookCard />}
      {frame >= ACT1_SEARCH_FROM && (
        <AbsoluteFill style={{ opacity: winIn }}>
          <Backdrop />
          <Camera cam={cam} fit={STAGE_FIT} centerY={STAGE_CENTER_Y}>
            <Window>
              {!isVerify ? (
                <>
                  <Recording src={searchMp4} srcFrame={searchSrc} />
                  <Pointer meta={clips.search} srcFrame={searchSrc} />
                </>
              ) : (
                <>
                  <Recording src={verifyMp4} srcFrame={verifySrc} />
                  {frame >= 460 && (
                    <>
                      <Sweep rects={SENTENCE} progress={sweep} />
                      <NumberMark rect={SRC_15} progress={numMark} />
                      <NumberMark rect={SRC_1806} progress={numMark} />
                    </>
                  )}
                  <Pointer meta={V} srcFrame={verifySrc} opacity={kf(frame, [396, 410], [1, 0])} />
                </>
              )}
            </Window>
          </Camera>
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
}
