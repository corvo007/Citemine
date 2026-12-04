import { AbsoluteFill, useCurrentFrame } from "remotion";
import tableMp4 from "../../assets/clips/table.mp4";
import { clips, measured } from "../Kit/Clip";
import { camAt, kf, remapAt } from "../Kit/Motion";
import { Camera, Pointer, Recording, Window } from "../Kit/Screen";
import { Ring } from "../Kit/Marks";
import { Caption } from "../Kit/Caption";
import { Backdrop } from "../Kit/Type";

// Real recording: capture/Scenarios.mjs `table` on run q-1796411379131-uymsrv. Evidence [1] is Table 5 of
// "Targeted Protein Degradation in Cancer" (Biomolecules 2026), full text from the publisher's HTML (not a
// local PDF parse, so the caption makes no claim about the PDF parser). Clicking its card opens the source
// panel, which shows the table with its caption and column headers, as the app stores and shows it.
// Added emphasis, not in the app: the ring on the table caption.

const C = clips.table;
const CAPTION = measured(C, "table", "Table 5.", 1)[0];

export const TABLES_FRAMES = 172;

const REMAP: Array<[number, number]> = [
  [0, 46],
  [30, 86], // card clicked
  [70, 190], // panel open, pointer moves off (2.6x)
  [112, 300], // scrolled to the table (2.6x)
  [TABLES_FRAMES, 454],
];

export function Tables() {
  const frame = useCurrentFrame();
  const src = remapAt(frame, REMAP);
  const cam = camAt(frame, [
    { f: 0, x: 1000, y: 320, z: 1.35, ry: 6 },
    { f: 34, x: 1000, y: 330, z: 1.4 },
    { f: 80, x: 975, y: 380, z: 1.7 },
    { f: 118, x: 975, y: 392, z: 2.25 },
    { f: TABLES_FRAMES, x: 985, y: 392, z: 2.35 },
  ]);
  const ring = kf(frame, [116, 146], [0, 1]);
  return (
    <AbsoluteFill>
      <Backdrop />
      <Camera cam={cam}>
        <Window>
          <Recording src={tableMp4} srcFrame={src} />
          {frame >= 116 && <Ring rect={CAPTION} progress={ring} />}
          <Pointer meta={C} srcFrame={src} opacity={kf(frame, [64, 78], [1, 0])} />
        </Window>
      </Camera>
      <Caption text="Tables keep their headers." note="Table 5 · Biomolecules 2026 · evidence [1] of the same answer" from={40} to={TABLES_FRAMES + 4} />
    </AbsoluteFill>
  );
}
