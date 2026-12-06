import { AbsoluteFill, useCurrentFrame } from "remotion";
import gapsMp4 from "../../assets/clips/gaps.mp4";
import { clips } from "../Kit/Clip";
import { kf, OUT, remapAt } from "../Kit/Motion";
import { Camera, Pointer, Recording, Window } from "../Kit/Screen";
import { LeaderCallout } from "../Kit/Marks";
import { Backdrop } from "../Kit/Type";
import { GAPS_FRAMES, STAGE_CENTER_Y, STAGE_FIT } from "./Subtitles";

// Shot 05 (8.00 s): Strict 1.0x native playback speed (zero slow-motion, zero erratic speed shifts).
// Holds cleanly on initial state during "Need what's still unsolved?", then plays at exact 1.0x
// native speed: glides to "Research gap 15", clicks right on "fifteen research gaps, one click."
// (f 128), and rests cleanly on the filtered Q1 cards.

const GAP_CHIP_RECT = { x: 1126, y: 144, w: 108, h: 24 };
const STATIC_CAM = { x: 640, y: 400, z: 1.0 };

// Exact 1.0x playback starting at f 74:
//   f  74: src  14 (pointer starts moving)
//   f 128: src  68 (click "Research gap 15")
//   f 210: src 150 (filtered list settled & gentle natural browse)
const REMAP: Array<[number, number]> = [
  [0, 14],
  [74, 14],
  [210, 150],
  [GAPS_FRAMES, 150],
];

export function Gaps() {
  const frame = useCurrentFrame();
  const src = remapAt(frame, REMAP);
  const callout = kf(frame, [130, 142, 214, 226], [0, 1, 1, 0], OUT);

  return (
    <AbsoluteFill>
      <Backdrop />
      <Camera cam={STATIC_CAM} fit={STAGE_FIT} centerY={STAGE_CENTER_Y}>
        <Window>
          <Recording src={gapsMp4} srcFrame={src} />
          <Pointer meta={clips.gaps} srcFrame={src} opacity={kf(frame, [134, 144], [1, 0])} />
        </Window>
        <LeaderCallout target={GAP_CHIP_RECT} label="15 research gaps · 1 click" dx={52} dy={-4} progress={callout} />
      </Camera>
    </AbsoluteFill>
  );
}
