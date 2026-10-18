import { z } from "zod";
import type { ContentRegion } from "@/Types/Retrieval";

/** Minimum usable article text for this library's English-language research papers. */
export const MIN_ARTICLE_WORDS = 1_000;

export const bodyAssessmentSchema = z.object({
  bodyPresent: z.boolean(),
  reason: z.string(),
  bodyChars: z.number(),
  bodyWords: z.number(),
  abstract: z.string(),
  title: z.string(),
});
export type BodyAssessment = z.infer<typeof bodyAssessmentSchema>;

function headingKey(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^[\d.]+\s*/, "")
    .replace(/[\s:：.\-–]/g, "");
}
const ABSTRACT = /^(?:abstract|summary|摘要|要旨)$/;
const REFERENCES = /^(?:references(?:\(\d+\))?|bibliography|参考文献)$/;

function visibleText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A document-level length gate, not a section classifier or completeness check. */
export function assessBodyPresence(regions: readonly ContentRegion[], knownAbstract = ""): BodyAssessment {
  const title = regions.find((r) => r.layoutLabel === "Title")?.content.trim() ?? "";
  const abstractParts: string[] = [];
  let inReferences = false;
  let bodyChars = 0;
  let bodyWords = 0;
  const seen = new Set<string>();
  for (const region of regions) {
    const caption = headingKey(region.caption ?? "");
    const label = region.layoutLabel.toLowerCase();
    if (/section[-_ ]?header/.test(label)) {
      inReferences = REFERENCES.test(headingKey(region.content));
      continue;
    }
    if (label === "abstract" || ABSTRACT.test(caption)) {
      if (region.content.trim().length > 50) abstractParts.push(region.content.trim());
      // Some extractors label the entire article Abstract: still count its text below.
    }
    if (region.type !== "text" || /title|header|footer|footnote|reference|caption|number/.test(label)) continue;
    if (REFERENCES.test(caption) || (inReferences && !caption)) continue;
    const text = visibleText(region.content);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    bodyChars += text.length;
    bodyWords += (text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) ?? []).length;
  }
  const bodyPresent = bodyWords >= MIN_ARTICLE_WORDS;
  return bodyAssessmentSchema.parse({
    bodyPresent,
    reason: bodyPresent ? "minimum-word-count-met" : "below-minimum-word-count",
    bodyChars,
    bodyWords,
    abstract: knownAbstract || abstractParts.join("\n\n"),
    title,
  });
}
