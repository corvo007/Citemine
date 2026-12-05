import { AbsoluteFill, useCurrentFrame } from "remotion";
import verifyMp4 from "../../assets/clips/verify.mp4";
import { clips, measured } from "../Kit/Clip";
import { camAt, kf, remapAt } from "../Kit/Motion";
import { VERIFY_HANDOFF_SRC } from "./Verify";
import { Camera, Pointer, Recording, Window } from "../Kit/Screen";
import { Ring } from "../Kit/Marks";
import { Caption } from "../Kit/Caption";
import { Backdrop } from "../Kit/Type";

// The second half of the same take as Verify (capture/Scenarios.mjs `verify`, run q-1796411379131-uymsrv):
// the passage panel closes, the evidence list scrolls back up, and evidence [1] opens on its table. Playing
// one recording across both scenes means no cut and no cleared screen between them (12-05 teardown: the
// films it compares against keep the window on screen and never clear between sections).
// Evidence [1] is Table 5 of "Targeted Protein Degradation in Cancer" (Biomolecules 2026), full text from
// the publisher's HTML, not a local PDF parse, so the caption makes no claim about the PDF parser.
// This table is seven columns wide in a narrower panel, so the app scrolls it sideways; the camera stays on
// the left columns (compound, target, weight, clogP, phase), where every cell reads whole.
// Added emphasis, not in the app: the ring on the table caption.

const C = clips.verify;
const CAPTION = measured(C, "table", "Table 5.", 1)[0];

/** Runs to the track's lift (film bar 24), where Sources takes over. */
export const TABLES_FRAMES = 228;

const REMAP: Array<[number, number]> = [
  [0, VERIFY_HANDOFF_SRC], // the passage still on screen, where Verify ended
  [40, 752], // panel closed, list scrolled back to the top
  [78, 998], // the table card clicked
  [120, 1067], // its panel open
  [168, 1180], // scrolling into the table
  [TABLES_FRAMES, 1300],
];

export function Tables() {
  const frame = useCurrentFrame();
  const src = remapAt(frame, REMAP);
  const cam = camAt(frame, [
    // Verify's last camera, so the shot continues from the same framing.
    { f: 0, x: 964, y: 514, z: 2.55 },
    { f: 48, x: 1020, y: 400, z: 1.6 },
    { f: 110, x: 1040, y: 360, z: 1.42 },
    { f: 170, x: 880, y: 366, z: 2.1 },
    { f: TABLES_FRAMES, x: 864, y: 372, z: 2.5 },
  ]);
  const ring = kf(frame, [176, 206], [0, 1]);
  return (
    <AbsoluteFill>
      <Backdrop />
      <Camera cam={cam}>
        <Window>
          <Recording src={verifyMp4} srcFrame={src} />
          {frame >= 176 && <Ring rect={CAPTION} progress={ring} />}
          <Pointer meta={C} srcFrame={src} opacity={kf(frame, [124, 140], [1, 0])} />
        </Window>
      </Camera>
      <Caption
        text="Tables keep their headers."
        zh="表格保留表头"
        note="Table 5 · Biomolecules 2026 · evidence [1] of the same answer"
        from={70}
        to={190}
      />
    </AbsoluteFill>
  );
}
