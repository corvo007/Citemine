import type { SubtitleCue } from "../Kit/Caption";

/**
 * Single source of truth for the 11-shot one-line-per-shot Promo timeline (81.4 s @ 30 fps).
 * Every visual focus has its own dedicated MiniMax speech-2.8-hd audio clip (zero sub-clause
 * guessing), zero em-dashes, and strict 1.0x native interaction playback speed.
 */

export const FPS = 30;
/** Lifted macOS window framing: window bottom rests at y = 956 px, leaving a clean 124 px subtitle rail. */
export const STAGE_FIT = 1.12;
export const STAGE_CENTER_Y = 508;

// Scene durations (frames @ 30 fps)
export const ACT1_FRAMES = 588; // 19.60 s (Shots 01-03: Hook + Search + Page 1 verify)
export const MENTION_FRAMES = 264; //  8.80 s (Shot 04: 8 f lead + 231 f VO + 25 f breath)
export const GAPS_FRAMES = 240; //  8.00 s (Shot 05: 8 f lead + 208 f VO + 24 f breath)
export const DR_TABLE_FRAMES = 210; //  7.00 s (Shot 06: 8 f lead + 186 f VO + 16 f breath)
export const DR_FIGURE_FRAMES = 132; //  4.40 s (Shot 07: 6 f lead +  93 f VO + 33 f read hold)
export const DR_FDA_FRAMES = 180; //  6.00 s (Shot 08: 6 f lead + 132 f VO + 42 f read hold)
export const REPORT_FRAMES = DR_TABLE_FRAMES + DR_FIGURE_FRAMES + DR_FDA_FRAMES; // 522 f (17.40 s)
export const NOTES_FRAMES = 198; //  6.60 s (Shot 09: 8 f lead + 160 f VO + 30 f breath)
export const SOURCES_FRAMES = 210; //  7.00 s (Shot 10: 6 f lead + 170 f VO + 34 f scan hold)
export const BRAND_FRAMES = 420; // 14.00 s (Shot 11: 6 f + 168 f eco + 16 f + 160 f cta + 70 f hold)

// Scene start frames
export const ACT1_FROM = 0;
export const MENTION_FROM = ACT1_FROM + ACT1_FRAMES; // 588
export const GAPS_FROM = MENTION_FROM + MENTION_FRAMES; // 852
export const REPORT_FROM = GAPS_FROM + GAPS_FRAMES; // 1092
export const NOTES_FROM = REPORT_FROM + REPORT_FRAMES; // 1614
export const SOURCES_FROM = NOTES_FROM + NOTES_FRAMES; // 1812
export const BRAND_FROM = SOURCES_FROM + SOURCES_FRAMES; // 2022
export const PROMO_FRAMES = BRAND_FROM + BRAND_FRAMES; // 2442 (81.40 s)

// Exact per-shot voiceover spans (for audio scheduling + smooth BGM ducking)
export const VO_SPANS: Array<{ id: string; from: number; dur: number }> = [
  { id: "act1", from: ACT1_FROM, dur: 535 },
  { id: "s04-mention", from: MENTION_FROM + 8, dur: 231 },
  { id: "s05-gaps", from: GAPS_FROM + 8, dur: 208 },
  { id: "s06-table", from: REPORT_FROM + 8, dur: 186 },
  { id: "s07-figure", from: REPORT_FROM + DR_TABLE_FRAMES + 6, dur: 93 },
  { id: "s08-fda", from: REPORT_FROM + DR_TABLE_FRAMES + DR_FIGURE_FRAMES + 6, dur: 132 },
  { id: "s09-notes", from: NOTES_FROM + 8, dur: 160 },
  { id: "s10-sources", from: SOURCES_FROM + 6, dur: 170 },
  { id: "s11a-eco", from: BRAND_FROM + 6, dur: 168 },
  { id: "s11b-cta", from: BRAND_FROM + 190, dur: 160 },
];

/**
 * Single-line display subtitles (Option B bottom rail + exported .srt), zero em-dashes,
 * bound directly to each shot's own audio clip.
 */
export const PROMO_SUBTITLES: SubtitleCue[] = [
  // Shots 01-03 (Act 1, exact timestamps from pilot-b2-trustworth-dyn.timestamps.json)
  { from: 0, to: 106, text: "Need an exact dose or figure? It's rarely in the abstract." },
  { from: 116, to: 272, text: "Ask about oral PROTAC bioavailability. CiteMine searches full text, not just abstracts." },
  { from: 283, to: 320, text: "Click citation three." },
  { from: 325, to: 388, text: "Schade's abstract? Nothing." },
  { from: 396, to: 540, text: "Right below it, on page one: 15% of 1,806 PROTACs." },

  // Shot 04 · Mention (s04-mention: 231 f from MENTION_FROM + 8)
  { from: MENTION_FROM + 8, to: MENTION_FROM + 64, text: "Want to compare against another paper?" },
  { from: MENTION_FROM + 66, to: MENTION_FROM + 242, text: "Type @ to pin Schade 2024 into a follow-up, without losing context." },

  // Shot 05 · Gaps (s05-gaps: 208 f from GAPS_FROM + 8)
  { from: GAPS_FROM + 8, to: GAPS_FROM + 58, text: "Need what's still unsolved?" },
  { from: GAPS_FROM + 60, to: GAPS_FROM + 218, text: "Filter every passage by discourse role: 15 research gaps, one click." },

  // Shot 06 · Deep Research Table 3 (s06-table: 186 f from REPORT_FROM + 8)
  { from: REPORT_FROM + 8, to: REPORT_FROM + 88, text: "For a full field review, launch Deep Research." },
  { from: REPORT_FROM + 90, to: REPORT_FROM + 198, text: "It synthesizes full text into structured comparison tables," },

  // Shot 07 · Deep Research Figure 1 (s07-figure: 93 f from REPORT_FROM + DR_TABLE_FRAMES + 6)
  {
    from: REPORT_FROM + DR_TABLE_FRAMES + 6,
    to: REPORT_FROM + DR_TABLE_FRAMES + 106,
    text: "mechanism diagrams with every caption cited,",
  },

  // Shot 08 · Deep Research Drugs@FDA (s08-fda: 132 f from REPORT_FROM + DR_TABLE_FRAMES + DR_FIGURE_FRAMES + 6)
  {
    from: REPORT_FROM + DR_TABLE_FRAMES + DR_FIGURE_FRAMES + 6,
    to: REPORT_FROM + DR_TABLE_FRAMES + DR_FIGURE_FRAMES + 144,
    text: "and live Drugs@FDA records, traced straight to the application number.",
  },

  // Shot 09 · Research notes (s09-notes: 160 f from NOTES_FROM + 8)
  { from: NOTES_FROM + 8, to: NOTES_FROM + 56, text: "Nothing is a black box." },
  { from: NOTES_FROM + 58, to: NOTES_FROM + 172, text: "Open the research notes to inspect every sub-question and source." },

  // Shot 10 · 24 Built-in Sources (s10-sources: 170 f from SOURCES_FROM + 6)
  { from: SOURCES_FROM + 6, to: SOURCES_FROM + 180, text: "24 built-in sources, from PubMed and ClinicalTrials.gov to FDA, EMA, and ChEMBL." },

  // Shot 11 · Brand CTA (s11a-eco + s11b-cta)
  { from: BRAND_FROM + 6, to: BRAND_FROM + 178, text: "Sync Zotero, fetch campus full text, bring your own keys, or connect via MCP." },
  { from: BRAND_FROM + 190, to: BRAND_FROM + 356, text: "CiteMine: trace every sentence to its source. Free and open source." },
];
