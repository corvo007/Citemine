import { z } from "zod";
import searchJson from "../../assets/clips/search.json";
import verifyJson from "../../assets/clips/verify.json";
import tableJson from "../../assets/clips/table.json";
import reportJson from "../../assets/clips/report.json";
import gapsJson from "../../assets/clips/gaps.json";
import notesJson from "../../assets/clips/notes.json";
import mentionJson from "../../assets/clips/mention.json";

/** A text's rects on one line, in page CSS px of the 1280 x 800 recording. */
const rectSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
export type Rect = z.infer<typeof rectSchema>;

/** What capture/Encode.mjs writes next to each clip: marks and the pointer per frame, measured text rects. */
const clipMetaSchema = z.object({
  fps: z.number(),
  frames: z.number(),
  view: z.object({ width: z.number(), height: z.number() }),
  marks: z.record(z.string(), z.number()),
  measures: z.record(z.string(), z.record(z.string(), z.array(z.array(rectSchema)))).default({}),
  cursor: z.array(z.tuple([z.number(), z.number(), z.number()])),
});
export type ClipMeta = z.infer<typeof clipMetaSchema>;

export const clips = {
  search: clipMetaSchema.parse(searchJson),
  verify: clipMetaSchema.parse(verifyJson),
  table: clipMetaSchema.parse(tableJson),
  report: clipMetaSchema.parse(reportJson),
  gaps: clipMetaSchema.parse(gapsJson),
  notes: clipMetaSchema.parse(notesJson),
  mention: clipMetaSchema.parse(mentionJson),
};

/** The n-th on-screen occurrence of a measured text at a measure point; throws if the capture lacks it. */
export function measured(meta: ClipMeta, at: string, text: string, occurrence = 0): Rect[] {
  const found = meta.measures[at]?.[text]?.[occurrence];
  if (found == null) throw new Error(`no measure "${text}" #${occurrence} at "${at}"`);
  return found;
}

/** Bounding box of a text's line rects. */
export function union(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const r = Math.max(...rects.map((q) => q.x + q.w));
  const b = Math.max(...rects.map((q) => q.y + q.h));
  return { x, y, w: r - x, h: b - y };
}

export const center = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
