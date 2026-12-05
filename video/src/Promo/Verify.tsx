import { AbsoluteFill, useCurrentFrame } from "remotion";
import verifyMp4 from "../../assets/clips/verify.mp4";
import { center, clips, measured, union } from "../Kit/Clip";
import { camAt, kf, OUT, remapAt } from "../Kit/Motion";
import { Camera, Pointer, Recording, Window } from "../Kit/Screen";
import { NumberMark, Ring, Sweep } from "../Kit/Marks";
import { Caption } from "../Kit/Caption";
import { Backdrop } from "../Kit/Type";

// Real recording: capture/Scenarios.mjs `verify` on run q-1796411379131-uymsrv. The answer's first sentence
// cites evidence [3], Schade et al. 2024 (J Med Chem), whose stored passage is on page 1 of the PDF. Hovering
// [3] shows the app's preview card; Inspect focuses the evidence card; clicking it opens the source panel
// with the abstract above the cited passage, which the recording scrolls into view.
// Added emphasis, not in the app: the blue marks on "1806" and "15%" in the answer and the passage, the
// yellow sweep over the cited sentence, the ring on the "Page 1" badge, and the arc joining the two "15%".

const V = clips.verify;
const ANS_15 = measured(V, "answer", "15%")[0];
const ANS_1806 = measured(V, "answer", "1806")[0];
const SENTENCE = measured(
  V,
  "passage",
  "A seminal statistical analysis found rat oral bioavailabilities of ≥25% for only 15% of the 1806 PROTACs synthesized and studied at oral doses up to 30 mg/kg.",
);
// Occurrence 2 of each number is the one in the passage (0 is the answer, 1 the evidence card).
const SRC_15 = measured(V, "passage", "15%", 2)[0];
const SRC_1806 = measured(V, "passage", "1806", 2)[0];
const PAGE = measured(V, "panelOpen", "Page 1")[0];

export const VERIFY_FRAMES = 457;
/** Where Tables picks up the same recording, so the two scenes play one continuous take. */
export const VERIFY_HANDOFF_SRC = 616;

const REMAP: Array<[number, number]> = [
  [0, 0],
  [100, 110], // pointer reaches [3], preview card opening
  [150, 165], // preview held
  [185, 201], // Inspect clicked
  [240, 314], // evidence card focused and clicked (2x)
  [285, 390], // source panel open
  [330, 460], // abstract shown, scroll begins
  [380, 562], // cited passage settled
  [VERIFY_FRAMES, 652],
];

export function Verify() {
  const frame = useCurrentFrame();
  const src = remapAt(frame, REMAP);
  const sentence = union(SENTENCE);
  const sc = center(sentence);
  const cam = camAt(frame, [
    { f: 0, x: 592, y: 430, z: 1.45 },
    { f: 36, x: 520, y: 280, z: 2.3 },
    { f: 100, x: 340, y: 232, z: 2.15 },
    { f: 185, x: 340, y: 236, z: 2.1 },
    { f: 240, x: 820, y: 380, z: 1.2 },
    { f: 285, x: 980, y: 300, z: 1.55 },
    { f: 330, x: 960, y: 240, z: 1.95 },
    { f: 380, x: sc.x + 6, y: sc.y - 10, z: 2.4 },
    { f: VERIFY_FRAMES, x: sc.x + 2, y: sc.y - 6, z: 2.55 },
  ]);
  const ansMark = kf(frame, [22, 40], [0, 1]);
  // Gone before the preview card opens: the card is part of the recording and the marks would sit on it.
  const ansFade = kf(frame, [86, 98], [1, 0]);
  const sweep = kf(frame, [386, 414], [0, 1]);
  const srcMark = kf(frame, [414, 426], [0, 1]);
  const ring = kf(frame, [292, 326], [0, 1], OUT);
  return (
    <AbsoluteFill>
      <Backdrop />
      <Camera cam={cam}>
        <Window>
          <Recording src={verifyMp4} srcFrame={src} />
          {ansFade > 0 && (
            <div style={{ opacity: ansFade }}>
              <NumberMark rect={ANS_1806} progress={ansMark} />
              <NumberMark rect={ANS_15} progress={ansMark} />
            </div>
          )}
          {frame >= 290 && <Ring rect={PAGE} progress={ring} />}
          {frame >= 380 && (
            <>
              <Sweep rects={SENTENCE} progress={sweep} />
              <NumberMark rect={SRC_15} progress={srcMark} />
              <NumberMark rect={SRC_1806} progress={srcMark} />
            </>
          )}
          <Pointer meta={V} srcFrame={src} opacity={kf(frame, [340, 356], [1, 0])} />
        </Window>
      </Camera>
      <Caption text="Click any citation." zh="点开任意引用" from={60} to={190} />
      <Caption text="The abstract doesn't have the number." zh="摘要里没有这个数" from={288} to={352} />
      <Caption
        text="The body text does. Page 1."
        zh="正文第 1 页有"
        note="Schade et al. 2024 · J Med Chem"
        from={384}
        to={VERIFY_FRAMES + 4}
      />
    </AbsoluteFill>
  );
}
