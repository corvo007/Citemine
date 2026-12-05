import { AbsoluteFill, useCurrentFrame } from "remotion";
import reportMp4 from "../../assets/clips/report.mp4";
import { camAt, kf, remapAt } from "../Kit/Motion";
import { Camera, Recording, Window } from "../Kit/Screen";
import { Caption } from "../Kit/Caption";
import { Backdrop } from "../Kit/Type";

// Real recording: capture/Scenarios.mjs `report` on the finished English Deep Research run
// q-1796406560263-q97oim (2026-12-05, GLM-5.3, two research rounds, $5.89): 1,205 passages audited
// into 7 chapters with 16 subsections, 15 tables, 3 diagrams and 106 references, among them 19
// ClinicalTrials.gov records and 2 FDA application numbers. The shots are the report's own views:
// Table 3 (the E3-ligand landscape), Figure 1 with its cited caption, and reference [65], the
// Drugs@FDA record for NDA219835 as the app stores it. This scene only retimes the recording and
// moves the camera; it adds no marks.

export const REPORT_FRAMES = 300;

const REMAP: Array<[number, number]> = [
  [0, 20],
  [60, 120], // reading the abstract
  [120, 564], // the property-budget table
  [180, 814], // the mechanism diagram with its cited caption
  [250, 1079], // reference [65], the Drugs@FDA record
  [REPORT_FRAMES, 1240],
];

export function Report() {
  const frame = useCurrentFrame();
  const src = remapAt(frame, REMAP);
  const cam = camAt(frame, [
    { f: 0, x: 620, y: 300, z: 1.18, ry: 5 },
    { f: 60, x: 620, y: 360, z: 1.3 },
    { f: 120, x: 640, y: 400, z: 1.45 },
    { f: 180, x: 640, y: 400, z: 1.45 },
    { f: 250, x: 600, y: 300, z: 1.62 },
    { f: REPORT_FRAMES, x: 600, y: 330, z: 1.7 },
  ]);
  return (
    <AbsoluteFill>
      <Backdrop />
      <Camera cam={cam}>
        <Window>
          <Recording src={reportMp4} srcFrame={src} />
        </Window>
      </Camera>
      <Caption
        text="A review you can take apart."
        zh="可以逐节核对的综述"
        note="7 chapters · 15 tables · 3 diagrams · 106 references"
        from={20}
        to={150}
      />
      <Caption
        text="Every source kept whole."
        zh="每条来源完整留存"
        note="Reference [65]: Drugs@FDA NDA219835, as retrieved"
        from={248}
        to={REPORT_FRAMES + 4}
      />
    </AbsoluteFill>
  );
}
