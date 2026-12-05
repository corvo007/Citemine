import type { ReactNode } from "react";
import { AbsoluteFill, Audio, Sequence, useCurrentFrame } from "remotion";
import music from "../../assets/audio/music/new-bass-01.mp3";
import whooshSoft from "../../assets/audio/sfx/whoosh-soft.mp3";
import whooshSwish from "../../assets/audio/sfx/whoosh-swish.mp3";
import clickSoft from "../../assets/audio/sfx/click-soft.wav";
import tick from "../../assets/audio/sfx/tick.wav";
import pop from "../../assets/audio/sfx/pop.wav";
import riser from "../../assets/audio/sfx/riser.mp3";
import impact from "../../assets/audio/sfx/impact-soft.mp3";
import { bar, BAR, MUSIC_TRIM } from "../Kit/Motion";
import { Card } from "../Kit/Type";
import { Hook } from "./Hook";
import { Ask, ASK_DROP, ASK_FRAMES } from "./Ask";
import { Verify, VERIFY_FRAMES } from "./Verify";
import { Tables, TABLES_FRAMES } from "./Tables";
import { Sources } from "./Sources";
import { Research, RESEARCH_FRAMES } from "./Research";
import { Report, REPORT_FRAMES } from "./Report";
import { Brand } from "./Brand";

// The YouTube promo, 16:9. Every product shot is the real app recorded by capture/Record.mjs (or the
// Deep Research time-lapse); each scene file names its run and lists what is added on top. Music:
// "New Bass 01" by Lily J (Mixkit free license, assets/audio/SOURCES.md), entered at its bar 4 so the
// drop lands when the search's first evidence arrives.

type Shot = { name: string; from: number; frames: number; render: () => ReactNode };

const shots: Shot[] = [];
let at = 0;
function add(name: string, frames: number, render: () => ReactNode) {
  shots.push({ name, from: at, frames, render });
  const from = at;
  at += frames;
  return from;
}

// The search's first evidence lands on film bar 8; the hook fills everything before Ask begins.
const ASK_FROM = bar(8) - ASK_DROP;
add("Hook", ASK_FROM, () => <Hook />);
add("Ask", ASK_FRAMES, () => <Ask />);
const VERIFY_FROM = add("Verify", VERIFY_FRAMES, () => <Verify />);
const TABLES_CARD = add("Card: tables", 60, () => <Card text={"Numbers live in *tables.*"} out={60} />);
const TABLES_FROM = add("Tables", TABLES_FRAMES, () => <Tables />);
const SOURCE_BEAT = Math.round(BAR / 8);
// Sources rolls in on the track's lift (film bar 24) and hands over to Research on bar 28.
const SOURCES_FRAMES = bar(28) - bar(24) + 4;
const SOURCES_FROM = add("Sources", SOURCES_FRAMES, () => <Sources beat={SOURCE_BEAT} frames={SOURCES_FRAMES} />);
const RESEARCH_FROM = add("Research", RESEARCH_FRAMES, () => <Research />);
const REPORT_FROM = add("Report", REPORT_FRAMES, () => <Report />);
const BRAND_FRAMES = 330;
const BRAND_FROM = add("Brand", BRAND_FRAMES, () => <Brand frames={BRAND_FRAMES} />);

export const PROMO_FRAMES = at;

/** Sound effects at film frames: soft UI sounds where the recording clicks, whooshes on cuts. */
const SFX: Array<{ at: number; src: string; volume: number }> = [
  { at: ASK_FROM + 30, src: clickSoft, volume: 0.5 },
  { at: ASK_FROM + 196, src: pop, volume: 0.45 },
  { at: VERIFY_FROM + 185, src: clickSoft, volume: 0.55 },
  { at: VERIFY_FROM + 236, src: clickSoft, volume: 0.55 },
  { at: VERIFY_FROM + 292, src: tick, volume: 0.5 },
  { at: TABLES_CARD - 10, src: whooshSoft, volume: 0.45 },
  { at: TABLES_FROM - 8, src: whooshSwish, volume: 0.35 },
  { at: TABLES_FROM + 30, src: clickSoft, volume: 0.5 },
  ...Array.from({ length: 16 }, (_, i) => ({ at: SOURCES_FROM + i * SOURCE_BEAT, src: tick, volume: 0.26 })),
  { at: RESEARCH_FROM - 10, src: whooshSoft, volume: 0.4 },
  { at: REPORT_FROM - 8, src: whooshSwish, volume: 0.32 },
  { at: BRAND_FROM + 108 - 60, src: riser, volume: 0.35 },
  { at: BRAND_FROM + 108, src: impact, volume: 0.5 },
];

export function Promo() {
  const frame = useCurrentFrame();
  const fadeOut = Math.max(0, Math.min(1, (PROMO_FRAMES - frame) / 45));
  return (
    <AbsoluteFill style={{ background: "#f6f5f1" }}>
      {shots.map((s) => (
        <Sequence key={s.name} name={s.name} from={s.from} durationInFrames={s.frames}>
          {s.render()}
        </Sequence>
      ))}
      <Audio src={music} trimBefore={MUSIC_TRIM} volume={0.85 * fadeOut} />
      {SFX.map((s, i) => (
        <Sequence key={i} from={s.at} durationInFrames={120} name={`sfx ${i}`}>
          <Audio src={s.src} volume={s.volume} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}
