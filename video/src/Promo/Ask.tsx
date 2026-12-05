import { AbsoluteFill, useCurrentFrame } from "remotion";
import searchMp4 from "../../assets/clips/search.mp4";
import { clips } from "../Kit/Clip";
import { camAt, kf, OUT, remapAt } from "../Kit/Motion";
import { Camera, Pointer, Recording, Window } from "../Kit/Screen";
import { Caption, SpeedTag } from "../Kit/Caption";
import { Backdrop } from "../Kit/Type";

// Real recording: capture/Scenarios.mjs `search`, run q-1796411379131-uymsrv (2026-12-05, local mode,
// 53 passages from 33 papers, 31 s). The clip is the app as it ran; this scene only retimes it (typing at
// 1.1x, planning at 1.6x, the evidence stream at 5.6x, the answer at 1.6x; the tag says so) and moves the
// camera. The pointer is drawn from the recording's pointer log (headless capture draws none).

export const ASK_FRAMES = 516;
/** Local frame of the music drop: evidence starts arriving here. */
export const ASK_DROP = 286;

const REMAP: Array<[number, number]> = [
  [0, 40],
  [30, 80], // the box is clicked at source 68; typing starts at 80
  [196, 265], // submitted
  [ASK_DROP, 414], // first evidence card
  [390, 1000], // evidence listed, answer starting
  [ASK_FRAMES, 1207], // answer done
];

export function Ask() {
  const frame = useCurrentFrame();
  const src = remapAt(frame, REMAP);
  const cam = camAt(frame, [
    { f: 0, x: 500, y: 150, z: 1.45, rx: 7, ry: -9 },
    { f: 46, x: 470, y: 84, z: 1.95 },
    { f: 196, x: 470, y: 88, z: 1.95 },
    { f: 262, x: 640, y: 400, z: 1.0 },
    { f: ASK_DROP, x: 640, y: 400, z: 1.0 },
    { f: ASK_DROP + 22, x: 1098, y: 430, z: 1.55 },
    { f: 372, x: 1098, y: 470, z: 1.55 },
    { f: 412, x: 592, y: 420, z: 1.45 },
    { f: ASK_FRAMES, x: 592, y: 430, z: 1.45 },
  ]);
  const fadeIn = kf(frame, [0, 10], [0, 1], OUT);
  const sped = kf(frame, [200, 212, ASK_FRAMES - 30, ASK_FRAMES - 10], [0, 1, 1, 0]);
  return (
    <AbsoluteFill style={{ opacity: fadeIn }}>
      <Backdrop />
      <Camera cam={cam}>
        <Window>
          <Recording src={searchMp4} srcFrame={src} />
          <Pointer meta={clips.search} srcFrame={src} />
        </Window>
      </Camera>
      <SpeedTag on={sped} label="Real run, sped up" />
      <Caption
        text="It searches full text, passage by passage."
        zh="逐段检索全文"
        note="53 passages from 33 papers · 31 s"
        from={ASK_DROP + 10}
        to={410}
      />
    </AbsoluteFill>
  );
}
