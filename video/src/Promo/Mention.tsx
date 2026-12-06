import { AbsoluteFill, useCurrentFrame } from "remotion";
import mentionMp4 from "../../assets/clips/mention.mp4";
import { clips } from "../Kit/Clip";
import { kf, OUT, remapAt } from "../Kit/Motion";
import { Camera, Pointer, Recording, Window } from "../Kit/Screen";
import { LeaderCallout } from "../Kit/Marks";
import { Backdrop } from "../Kit/Type";
import { MENTION_FRAMES, STAGE_CENTER_Y, STAGE_FIT } from "./Subtitles";

// Shot 04 (8.80 s): Strict 1.0x native playback speed (zero slow-motion, zero camera motion).
// Holds cleanly on initial state during the opening question, then plays mention.mp4 at exact
// 1.0x native speed (168 f -> 168 f): clicks composer, types "Compare @Schade", opens "@ Cite a paper",
// pins "@Schade 2024", finishes typing, and rests cleanly on the final frame.

const CHIP_RECT = { x: 96, y: 694, w: 356, h: 24 };
const STATIC_CAM = { x: 640, y: 400, z: 1.0 };

// Exact 1.0x playback starting at f 44:
//   f  44: src  14 (pointer starts moving)
//   f  91: src  61 (click composer)
//   f 142: src 112 ("@ Cite a paper" popover open)
//   f 151: src 121 (Enter -> @Schade 2024 chip pinned)
//   f 212: src 182 (finished typing "with VHL degraders")
const REMAP: Array<[number, number]> = [
  [0, 14],
  [44, 14],
  [212, 182],
  [MENTION_FRAMES, 182],
];

export function Mention() {
  const frame = useCurrentFrame();
  const src = remapAt(frame, REMAP);
  const callout = kf(frame, [154, 166, 236, 248], [0, 1, 1, 0], OUT);

  return (
    <AbsoluteFill>
      <Backdrop />
      <Camera cam={STATIC_CAM} fit={STAGE_FIT} centerY={STAGE_CENTER_Y}>
        <Window>
          <Recording src={mentionMp4} srcFrame={src} />
          <Pointer meta={clips.mention} srcFrame={src} opacity={kf(frame, [96, 108], [1, 0])} />
        </Window>
        <LeaderCallout target={CHIP_RECT} label="Pin any paper with @" dx={-116} dy={-4} progress={callout} />
      </Camera>
    </AbsoluteFill>
  );
}
