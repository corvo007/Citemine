import { AbsoluteFill, useCurrentFrame } from "remotion";
import notesMp4 from "../../assets/clips/notes.mp4";
import { clips } from "../Kit/Clip";
import { kf, OUT, remapAt } from "../Kit/Motion";
import { Camera, Pointer, Recording, Window } from "../Kit/Screen";
import { LeaderCallout } from "../Kit/Marks";
import { Backdrop } from "../Kit/Type";
import { NOTES_FRAMES, STAGE_CENTER_Y, STAGE_FIT } from "./Subtitles";

// Shot 09 (6.60 s): Strict 1.0x native click speed, static hold for LeaderCallout on Coordinator,
// then calm scroll through SQ2 + SQ3 handoffs only after the callout fades out completely.

export const NOTES_HANDOFF_SRC = 290;

const COORD_RECT = { x: 230, y: 184, w: 74, h: 24 };
const STATIC_CAM = { x: 640, y: 400, z: 1.0 };

// Exact 1.0x approach & click (f 12 -> 66 maps src 15 -> 69), opens right on "Open the research notes"
const REMAP: Array<[number, number]> = [
  [0, 15],
  [12, 15],
  [66, 69], // exact 1.0x (54 f -> 54 f): clickNotes
  [96, 114], // smooth transition into notesOpen
  [132, 114], // completely still while LeaderCallout points to Coordinator badge
  [184, NOTES_HANDOFF_SRC], // steady scroll revealing SQ2 + SQ3 handoffs
  [NOTES_FRAMES, NOTES_HANDOFF_SRC],
];

export function Notes() {
  const frame = useCurrentFrame();
  const src = remapAt(frame, REMAP);
  const callout = kf(frame, [96, 106, 122, 130], [0, 1, 1, 0], OUT);

  return (
    <AbsoluteFill>
      <Backdrop />
      <Camera cam={STATIC_CAM} fit={STAGE_FIT} centerY={STAGE_CENTER_Y}>
        <Window>
          <Recording src={notesMp4} srcFrame={src} />
          <Pointer meta={clips.notes} srcFrame={src} opacity={kf(frame, [74, 84], [1, 0])} />
        </Window>
        <LeaderCallout target={COORD_RECT} label="Auditable research notes" dx={-242} dy={-8} progress={callout} />
      </Camera>
    </AbsoluteFill>
  );
}
