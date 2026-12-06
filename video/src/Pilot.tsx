import { AbsoluteFill, Audio, Sequence, useCurrentFrame } from "remotion";
import voMp3 from "../assets/audio/vo/pilot-b2-trustworth-dyn.mp3";
import bedMp3 from "../assets/audio/music/one-cool-minute.mp3";
import searchMp4 from "../assets/clips/search.mp4";
import verifyMp4 from "../assets/clips/verify.mp4";
import clickSoft from "../assets/audio/sfx/click-soft.wav";
import pop from "../assets/audio/sfx/pop.wav";
import tick from "../assets/audio/sfx/tick.wav";
import { clips, measured } from "./Kit/Clip";
import { camAt, kf, OUT, remapAt } from "./Kit/Motion";
import { Camera, Pointer, Recording, Window } from "./Kit/Screen";
import { LeaderCallout, NumberMark, Sweep } from "./Kit/Marks";
import { Backdrop, DISPLAY, Eyebrow, Statement, UI } from "./Kit/Type";
import { T } from "./Tokens";

// 20-second anti-dizzy voiced Pilot (RDD Session 2, 2026-12-06):
// - Audio-first pacing locked to MiniMax speech-2.8-hd (`English_Trustworth_Man`, speed 1.14, 17.82 s)
//   with exact measured timestamps from pilot-b2-trustworth-dyn.timestamps.json.
// - Anti-dizzy motion spec: zero zoom reversals, >85% exact static camera hold (Δx=Δy=Δz=0),
//   single gentle 1.2 s ease-out push (1.0 -> 1.52) on Page 1 verification, followed by a 5.5 s
//   completely locked hold so the viewer can read the highlighted passage without eye strain.
// - Calm CC0 bed (`one-cool-minute.mp3`, flat -15.5 dB RMS) ducked smoothly under voiceover.
// - Three-track division: voiceover carries full context, minimal <=4-word cue vanishes during reads.

export const PILOT_FRAMES = 594; // 19.8 s @ 30 fps (17.82 s VO + 2.0 s calm reading hold)

const V = clips.verify;
const SENTENCE = measured(
  V,
  "passage",
  "A seminal statistical analysis found rat oral bioavailabilities of ≥25% for only 15% of the 1806 PROTACs synthesized and studied at oral doses up to 30 mg/kg.",
);
const SRC_15 = measured(V, "passage", "15%", 2)[0];
const SRC_1806 = measured(V, "passage", "1806", 2)[0];
const PAGE = measured(V, "panelOpen", "Page 1")[0];

// Beat boundaries derived directly from pilot-b2-trustworth-dyn.timestamps.json (with ~0.25-0.35 s visual lead):
// 0.00-3.49 s (f 0-105):   "Need an exact dose or figure? It's rarely in the abstract."
// 3.89-9.02 s (f 117-271): "Ask about oral PROTAC bioavailability — CiteMine searches the full text, not just abstracts."
// 9.47-10.60 s (f 284-318):"Click citation three."
// 10.88-12.83 s (f 326-385):"Schade's abstract? Nothing."
// 13.25-17.68 s (f 398-530):"Right below it, on page one: fifteen percent of eighteen hundred and six PROTACs."
const SEARCH_FROM = 108; // 3.60 s (0.29 s visual lead before VO Beat 2)
const VERIFY_FROM = 274; // 9.13 s (0.34 s visual lead before "Click citation three.")

const SEARCH_REMAP: Array<[number, number]> = [
  [0, 74], // typing starts immediately
  [44, 265], // submitted
  [66, 414], // first evidence arrives
  [124, 1000], // evidence list populated, answer starting
  [VERIFY_FROM - SEARCH_FROM, 1207], // answer finished
];

const VERIFY_REMAP: Array<[number, number]> = [
  [0, 60], // pointer approaching [3]
  [26, 110], // hover [3], preview card opens
  [46, 201], // Inspect clicked
  [68, 314], // focused evidence card clicked
  [88, 390], // source panel open showing Abstract at top ("Schade's abstract? Nothing.")
  [120, 440], // hold on Abstract while VO says "Nothing."
  [152, 562], // smooth scroll down to Cited passage ("Right below it, on page one...")
  [PILOT_FRAMES - VERIFY_FROM, 610], // calm hold on Page 1 passage
];

function PilotHook() {
  const frame = useCurrentFrame();
  const abstractIn = kf(frame, [26, 44], [0, 1], OUT);
  const strike = kf(frame, [52, 74], [0, 1]);
  const lift = kf(frame, [20, 40], [0, -72], OUT);
  const outFade = kf(frame, [SEARCH_FROM - 10, SEARCH_FROM], [1, 0]);
  return (
    <AbsoluteFill style={{ opacity: outFade }}>
      <Backdrop />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16, transform: `translateY(${lift}px)` }}>
          <Eyebrow opacity={1}>CiteMine</Eyebrow>
          <Statement text={"The data you need\nis rarely in the *abstract.*"} start={-21} size={96} enter={11} />
        </div>
        <div
          style={{
            position: "absolute",
            top: 645,
            width: 980,
            opacity: abstractIn,
            transform: `translateY(${(1 - abstractIn) * 20}px)`,
            fontFamily: UI,
          }}
        >
          <div style={{ fontSize: 16, letterSpacing: 2.2, fontWeight: 650, color: T.faint, textTransform: "uppercase" }}>
            Abstract · Schade et al. 2024, J Med Chem
          </div>
          <div style={{ marginTop: 12, fontFamily: DISPLAY, fontSize: 26, lineHeight: 1.48, color: T.ink2 }}>
            “…we report the in vivo pharmacokinetic properties in mouse, rat, and dog of four clinical oral PROTACs
            and compare with an internally derived data set…”
          </div>
          <div style={{ marginTop: 16, display: "flex", gap: 14, fontSize: 21, fontWeight: 600 }}>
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

/** Minimal <=4-word floating anchor cue (Auday three-track division; vanishes completely during UI reads). */
function MicroCue({ label, opacity }: { label: string; opacity: number }) {
  if (opacity <= 0.01) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: 44,
        top: 34,
        padding: "8px 16px",
        borderRadius: 999,
        background: "rgb(20 20 19 / 0.72)",
        color: "#f6f4ef",
        fontFamily: UI,
        fontSize: 17,
        fontWeight: 550,
        letterSpacing: 0.1,
        opacity,
        zIndex: 100,
      }}
    >
      {label}
    </div>
  );
}

export function Pilot() {
  const frame = useCurrentFrame();
  const isVerify = frame >= VERIFY_FROM;
  const searchLocal = Math.max(0, frame - SEARCH_FROM);
  const verifyLocal = Math.max(0, frame - VERIFY_FROM);

  // Anti-dizzy camera: 100% exact static at z=1.0 across Search + Click [3] + Abstract check,
  // then ONE single gentle 1.2 s ease-out push (1.0 -> 1.52) to Page 1 passage, followed by 5.0 s locked hold.
  const cam = camAt(
    frame,
    [
      { f: 0, x: 640, y: 400, z: 1.0 },
      { f: 422, x: 640, y: 400, z: 1.0 },
      { f: 458, x: 955, y: 455, z: 1.52 },
      { f: PILOT_FRAMES, x: 955, y: 455, z: 1.52 },
    ],
    OUT,
  );

  const winIn = kf(frame, [SEARCH_FROM, SEARCH_FROM + 10], [0, 1], OUT);
  const endFade = kf(frame, [PILOT_FRAMES - 18, PILOT_FRAMES], [1, 0]);

  const searchSrc = remapAt(searchLocal, SEARCH_REMAP);
  const verifySrc = remapAt(verifyLocal, VERIFY_REMAP);

  // Highlights & leader callout on Page 1 passage (after camera has completely stopped moving at f 458!)
  const sweep = kf(frame, [462, 492], [0, 1]);
  const numMark = kf(frame, [490, 504], [0, 1]);
  const pageCallout = kf(frame, [372, 386, 420, 432], [0, 1, 1, 0], OUT);

  // Subtle <=4-word cues only during wide shots; completely hidden while reading Page 1 passage.
  const cueSearch = kf(frame, [SEARCH_FROM + 14, SEARCH_FROM + 26, VERIFY_FROM - 14, VERIFY_FROM - 2], [0, 1, 1, 0]);
  const cueAbstract = kf(frame, [356, 368, 412, 422], [0, 1, 1, 0]);

  // Smooth BGM ducking: 0.13 under speech (0-530 f), rising gently to 0.24 during final 2 s reading hold.
  const bedVol = kf(frame, [0, 15, 528, 548, PILOT_FRAMES - 24, PILOT_FRAMES], [0, 0.13, 0.13, 0.24, 0.24, 0]);

  return (
    <AbsoluteFill style={{ background: "#f6f5f1", opacity: endFade }}>
      {frame < SEARCH_FROM + 4 && <PilotHook />}

      {frame >= SEARCH_FROM && (
        <AbsoluteFill style={{ opacity: winIn }}>
          <Backdrop />
          <Camera cam={cam}>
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
            <LeaderCallout target={PAGE} label="Page 1 · Body text" dx={56} dy={-18} progress={pageCallout} />
          </Camera>
          <MicroCue label="Full text, not abstracts" opacity={cueSearch} />
          <MicroCue label="Abstract: missing" opacity={cueAbstract} />
        </AbsoluteFill>
      )}

      {/* Voiceover (locked B2: English_Trustworth_Man @ 1.14x) */}
      <Audio src={voMp3} volume={1.0} />
      {/* Calm CC0 ambient bed, ducked under speech */}
      <Audio src={bedMp3} volume={bedVol} />

      {/* Crisp UI SFX aligned to real clicks */}
      <Sequence from={SEARCH_FROM + 44} durationInFrames={30}>
        <Audio src={pop} volume={0.4} />
      </Sequence>
      <Sequence from={VERIFY_FROM + 46} durationInFrames={30}>
        <Audio src={clickSoft} volume={0.45} />
      </Sequence>
      <Sequence from={VERIFY_FROM + 68} durationInFrames={30}>
        <Audio src={clickSoft} volume={0.45} />
      </Sequence>
      <Sequence from={372} durationInFrames={30}>
        <Audio src={tick} volume={0.35} />
      </Sequence>
    </AbsoluteFill>
  );
}
