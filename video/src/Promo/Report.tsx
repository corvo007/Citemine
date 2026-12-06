import { AbsoluteFill, useCurrentFrame } from "remotion";
import reportMp4 from "../../assets/clips/report.mp4";
import { camAt, kf, OUT, remapAt } from "../Kit/Motion";
import { Camera, Recording, Window } from "../Kit/Screen";
import { Backdrop } from "../Kit/Type";
import {
  DR_FIGURE_FRAMES,
  DR_TABLE_FRAMES,
  REPORT_FRAMES,
  STAGE_CENTER_Y,
  STAGE_FIT,
} from "./Subtitles";

// Shots 06-08 (17.40 s total): Three dedicated one-line-per-shot views inside the same stationary
// Deep Research window, joined by silky 8-frame crossfades (zero high-speed scroll jumps):
//   - Shot 06 (f   0 - 210, 7.0 s): Report overview -> Table 3 (E3-ligand landscape)
//   - Shot 07 (f 210 - 342, 4.4 s): Figure 1 (chameleonic equilibrium mechanism diagram, 4.4 s hold)
//   - Shot 08 (f 342 - 522, 6.0 s): Reference [65] Drugs@FDA NDA219835 + single gentle push (1.0 -> 1.46)

const FIG_START = DR_TABLE_FRAMES; // 210
const FDA_START = DR_TABLE_FRAMES + DR_FIGURE_FRAMES; // 342

const OVERVIEW_REMAP: Array<[number, number]> = [
  [0, 20],
  [98, 118], // exact 1.0x natural drift on overview
];

const SRC_TABLE = 569;
const SRC_FIGURE = 824;
const SRC_FDA = 1240;

export function Report() {
  const frame = useCurrentFrame();
  const overviewSrc = remapAt(frame, OVERVIEW_REMAP);

  const tableAlpha = kf(frame, [90, 98], [0, 1], OUT);
  const figureAlpha = kf(frame, [FIG_START - 4, FIG_START + 4], [0, 1], OUT);
  const fdaAlpha = kf(frame, [FDA_START - 4, FDA_START + 4], [0, 1], OUT);

  // Single gentle ease-out push onto Drugs@FDA [65] once it settles, then locked still for 4.2 s
  const cam = camAt(
    frame,
    [
      { f: 0, x: 640, y: 400, z: 1.0 },
      { f: FDA_START + 14, x: 640, y: 400, z: 1.0 },
      { f: FDA_START + 50, x: 600, y: 335, z: 1.46 },
      { f: REPORT_FRAMES, x: 600, y: 335, z: 1.46 },
    ],
    OUT,
  );

  return (
    <AbsoluteFill>
      <Backdrop />
      <Camera cam={cam} fit={STAGE_FIT} centerY={STAGE_CENTER_Y}>
        <Window>
          {frame < 100 && <Recording src={reportMp4} srcFrame={overviewSrc} />}
          {frame >= 90 && frame < FIG_START + 6 && <Recording src={reportMp4} srcFrame={SRC_TABLE} opacity={tableAlpha} />}
          {frame >= FIG_START - 4 && frame < FDA_START + 6 && (
            <Recording src={reportMp4} srcFrame={SRC_FIGURE} opacity={figureAlpha} />
          )}
          {frame >= FDA_START - 4 && <Recording src={reportMp4} srcFrame={SRC_FDA} opacity={fdaAlpha} />}
        </Window>
      </Camera>
    </AbsoluteFill>
  );
}
