import { z } from "zod";
import type { ContentRegion } from "@/Types/Retrieval";
import { isNonEvidenceSection, isPublisherAccessPrompt } from "@/Lib/Evidence/ChunkFilter";

// ICU segments unspaced scripts (Chinese, Japanese, Thai) by dictionary, whatever the locale.
const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });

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
/** Figure and table legends, which Nature pages show in full even when the article is paywalled. */
const LEGEND_HEADING = /^\[?(?:extended\s+data\s+|supplementary\s+)?(?:fig(?:ure)?s?\.?|table)\s*s?\d/i;
/** Front and back matter a paywalled page can show without the article: never body for a paywall check. */
const NON_BODY_MATTER =
  /^(?:notes?|endnotes|footnotes|keypoints|highlights|glossary|graphicalabstract|significance(?:statement)?|(?:author|editor['’]?s?)summary)$/;

/** Markup removed; a tag starts with a letter, so "p < 0.001 … >" stays text rather than one long tag. */
function visibleText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/<\/?[a-z][^<>]*>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function countWords(text: string): number {
  let count = 0;
  for (const segment of WORDS.segment(text)) if (segment.isWordLike === true) count++;
  return count;
}

/** Words of extracted Markdown as the gate counts them: link targets, URLs and markup left out. */
export function countArticleWords(markdown: string): number {
  return countWords(visibleText(markdown));
}

/**
 * The abstract a PDF's layout model labelled, on the first page it labelled one: the paper's own record
 * when its metadata brings none. Only the model's label, not an "Abstract" heading, which some
 * extractors give the whole article. Later pages are left out: 26 of 208 cached PDFs had the label on
 * more than one page, the longest run 40,078 characters; on the first page, median 1,301 and p90 2,144
 * (11-15, 238 cached extractions). Null when no page carries the label.
 */
export function labelledAbstract(regions: readonly ContentRegion[]): string | null {
  const labelled = regions.filter(
    (r) => r.type === "text" && r.layoutLabel.toLowerCase() === "abstract" && r.content.trim().length > 50,
  );
  const first = labelled[0];
  if (first == null) return null;
  return labelled
    .filter((r) => r.pageNum === first.pageNum)
    .map((r) => r.content.trim())
    .join("\n\n");
}

/** A document-level length gate, not a section classifier or completeness check. */
export function assessBodyPresence(
  regions: readonly ContentRegion[],
  minWords: number,
  knownAbstract = "",
): BodyAssessment {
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
    bodyWords += countWords(text);
  }
  const bodyPresent = bodyWords >= minWords;
  return bodyAssessmentSchema.parse({
    bodyPresent,
    reason: bodyPresent ? "minimum-word-count-met" : "below-minimum-word-count",
    bodyChars,
    bodyWords,
    abstract: knownAbstract || abstractParts.join("\n\n"),
    title,
  });
}

/**
 * A publisher page that shows an access prompt ("Access this article", "Access options") and whose
 * text outside the abstract, front/back matter (key points, glossary, notes), figure and table legends
 * and non-evidence sections stays below the gate is a paywall preview, not the article: a Nature
 * review page with key points, abstract and glossary, a Nature research page with abstract and its
 * Extended Data legends, or a Springer page with abstract, endnotes and appendix pointers, reaches the
 * length gate on its own. Pages without an access prompt are never judged here, and a full article
 * that merely shows an access sidebar still clears the gate on its body sections.
 */
export function isPaywallPreview(regions: readonly ContentRegion[], minWords: number): boolean {
  if (!regions.some((r) => isPublisherAccessPrompt(r.caption ?? "") || isPublisherAccessPrompt(r.content)))
    return false;
  const body = regions.filter((r) => {
    const heading = r.caption ?? "";
    const key = headingKey(heading);
    return (
      !ABSTRACT.test(key) &&
      !NON_BODY_MATTER.test(key) &&
      !LEGEND_HEADING.test(heading.trim()) &&
      !isNonEvidenceSection(heading) &&
      !isNonEvidenceSection(r.content)
    );
  });
  return !assessBodyPresence(body, minWords).bodyPresent;
}
