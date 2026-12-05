import { AbsoluteFill, useCurrentFrame } from "remotion";
import lapseMp4 from "../../assets/clips/dr-lapse.mp4";
import { camAt, kf, OUT } from "../Kit/Motion";
import { Camera, Window } from "../Kit/Screen";
import { Recording } from "../Kit/Screen";
import { Caption, SpeedTag } from "../Kit/Caption";
import { Backdrop } from "../Kit/Type";

// Real time-lapse: capture/drwatch (cap/drwatch.mjs) screenshotted the timeline of the English Deep Research
// run q-1796406560263-q97oim every 45 s from start to the review stage (281 shots, 2026-12-05),
// encoded one shot per frame into assets/clips/dr-lapse.mp4. This scene plays it at a steady pace and the tag
// says it is sped up. The run's length is not shown: this one ran long (GLM-5.3, two rounds) and the README's
// typical figure is about 45 minutes.

export const RESEARCH_FRAMES = 230;
// The last shot (280) was taken after the run stopped on a revision error; the scene ends on 279.
const LAPSE_FRAMES = 280;
const W = 1440;
const H = 900;

export function Research() {
  const frame = useCurrentFrame();
  const src = kf(frame, [8, RESEARCH_FRAMES - 22], [0, LAPSE_FRAMES - 1], (t) => t);
  const cam = camAt(
    frame,
    [
      { f: 0, x: 720, y: 330, z: 1.08, rx: 9, ry: -7 },
      { f: 90, x: 720, y: 420, z: 1.18, rx: 4, ry: -3 },
      { f: RESEARCH_FRAMES, x: 720, y: 450, z: 1.3 },
    ],
    OUT,
  );
  const tag = kf(frame, [10, 24, RESEARCH_FRAMES - 14, RESEARCH_FRAMES], [0, 1, 1, 0]);
  return (
    <AbsoluteFill>
      <Backdrop />
      <Camera cam={{ ...cam, z: cam.z * (1280 / W) }} width={W} height={H}>
        <Window width={W} height={H}>
          <Recording src={lapseMp4} srcFrame={src} />
        </Window>
      </Camera>
      <SpeedTag on={tag} label="Real run, sped up" />
      <Caption
        text="Deep Research works in the background."
        zh="深度研究在后台进行"
        note="Agents search, read, check trials and FDA labels, then write and review"
        from={22}
        to={RESEARCH_FRAMES + 4}
      />
    </AbsoluteFill>
  );
}
