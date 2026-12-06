import { AbsoluteFill, Audio, Sequence, useCurrentFrame } from "remotion";
import bedMp3 from "../../assets/audio/music/one-cool-minute.mp3";
import voAct1 from "../../assets/audio/vo/pilot-b2-trustworth-dyn.mp3";
import voS04 from "../../assets/audio/vo/v2/s04-mention.mp3";
import voS05 from "../../assets/audio/vo/v2/s05-gaps.mp3";
import voS06 from "../../assets/audio/vo/v2/s06-table.mp3";
import voS07 from "../../assets/audio/vo/v2/s07-figure.mp3";
import voS08 from "../../assets/audio/vo/v2/s08-fda.mp3";
import voS09 from "../../assets/audio/vo/v2/s09-notes.mp3";
import voS10 from "../../assets/audio/vo/v2/s10-sources.mp3";
import voS11a from "../../assets/audio/vo/v2/s11a-eco.mp3";
import voS11b from "../../assets/audio/vo/v2/s11b-cta.mp3";
import clickSoft from "../../assets/audio/sfx/click-soft.wav";
import pop from "../../assets/audio/sfx/pop.wav";
import { SubtitleRail } from "../Kit/Caption";
import { kf } from "../Kit/Motion";
import { Act1, ACT1_SEARCH_FROM, ACT1_VERIFY_FROM } from "./Act1";
import { Mention } from "./Mention";
import { Gaps } from "./Gaps";
import { Report } from "./Report";
import { Notes } from "./Notes";
import { Sources } from "./Sources";
import { Brand } from "./Brand";
import {
  ACT1_FRAMES,
  ACT1_FROM,
  BRAND_FRAMES,
  BRAND_FROM,
  GAPS_FRAMES,
  GAPS_FROM,
  MENTION_FRAMES,
  MENTION_FROM,
  NOTES_FRAMES,
  NOTES_FROM,
  PROMO_FRAMES,
  PROMO_SUBTITLES,
  REPORT_FRAMES,
  REPORT_FROM,
  SOURCES_FRAMES,
  SOURCES_FROM,
  VO_SPANS,
} from "./Subtitles";

export { PROMO_FRAMES };

// Full 81.4 s voiced anti-dizzy YouTube Promo (11-shot one-line-per-shot architecture, 30 fps):
// - Every visual focus has its own dedicated MiniMax speech-2.8-hd clip (English_Trustworth_Man @ 1.14x).
// - Strict 1.0x native interaction speed across Mention, Gaps, and Notes (zero slow-motion drag).
// - Anti-dizzy camera: >85% exact static holds, only 2 single-direction pushes (Page 1 & Drugs@FDA),
//   zero zoom reversals, zero screen-clearing blue wipe bars.
// - Option B bottom-rail single-line subtitles (zero em-dashes), synced 1:1 with promo.en.srt.

const VO_SRCS = [voAct1, voS04, voS05, voS06, voS07, voS08, voS09, voS10, voS11a, voS11b];
const VO_TRACKS = VO_SPANS.map((span, i) => ({
  id: span.id,
  src: VO_SRCS[i],
  from: span.from,
  dur: span.dur + 15,
}));

const SFX: Array<{ at: number; src: string; volume: number }> = [
  { at: ACT1_FROM + ACT1_SEARCH_FROM + 44, src: pop, volume: 0.38 },
  { at: ACT1_FROM + ACT1_VERIFY_FROM + 46, src: clickSoft, volume: 0.42 },
  { at: ACT1_FROM + ACT1_VERIFY_FROM + 68, src: clickSoft, volume: 0.42 },
  { at: MENTION_FROM + 91, src: clickSoft, volume: 0.38 },
  { at: MENTION_FROM + 151, src: pop, volume: 0.38 },
  { at: GAPS_FROM + 128, src: clickSoft, volume: 0.42 },
  { at: NOTES_FROM + 66, src: clickSoft, volume: 0.42 },
];

/** Smoothly ducks ambient bed under voiceover spans (0.13 speech, 0.22 pause, fade-in/out). */
function bedVolumeAt(frame: number): number {
  const env = kf(frame, [0, 18, PROMO_FRAMES - 36, PROMO_FRAMES], [0, 1, 1, 0]);
  let speechWeight = 0;
  for (const s of VO_SPANS) {
    const w = kf(frame, [s.from - 10, s.from + 2, s.from + s.dur - 2, s.from + s.dur + 14], [0, 1, 1, 0]);
    if (w > speechWeight) speechWeight = w;
  }
  return env * (0.22 - speechWeight * 0.09);
}

export function Promo() {
  const frame = useCurrentFrame();
  const bedVol = bedVolumeAt(frame);

  return (
    <AbsoluteFill style={{ background: "#f6f5f1" }}>
      <Sequence name="Act1" from={ACT1_FROM} durationInFrames={ACT1_FRAMES}>
        <Act1 />
      </Sequence>
      <Sequence name="Mention" from={MENTION_FROM} durationInFrames={MENTION_FRAMES}>
        <Mention />
      </Sequence>
      <Sequence name="Gaps" from={GAPS_FROM} durationInFrames={GAPS_FRAMES}>
        <Gaps />
      </Sequence>
      <Sequence name="Report" from={REPORT_FROM} durationInFrames={REPORT_FRAMES}>
        <Report />
      </Sequence>
      <Sequence name="Notes" from={NOTES_FROM} durationInFrames={NOTES_FRAMES}>
        <Notes />
      </Sequence>
      <Sequence name="Sources" from={SOURCES_FROM} durationInFrames={SOURCES_FRAMES}>
        <Sources />
      </Sequence>
      <Sequence name="Brand" from={BRAND_FROM} durationInFrames={BRAND_FRAMES}>
        <Brand />
      </Sequence>

      <SubtitleRail cues={PROMO_SUBTITLES} />

      {VO_TRACKS.map((v) => (
        <Sequence key={v.id} name={`vo-${v.id}`} from={v.from} durationInFrames={v.dur}>
          <Audio src={v.src} volume={1.0} />
        </Sequence>
      ))}

      <Audio src={bedMp3} loop volume={bedVol} />

      {SFX.map((s, i) => (
        <Sequence key={i} name={`sfx-${i}`} from={s.at} durationInFrames={30}>
          <Audio src={s.src} volume={s.volume} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}
