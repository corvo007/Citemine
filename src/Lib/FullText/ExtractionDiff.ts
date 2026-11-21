import { z } from "zod";

/**
 * Compare two extractions of the same document. Pure: works on region content strings,
 * so it serves both stored evidence (rawPayload) and freshly projected objects.
 */

export const extractionSideSchema = z.object({
  objects: z.number(),
  textObjects: z.number(),
  tableObjects: z.number(),
  chars: z.number(),
  /** Math, unit and Greek characters that mis-encoded publisher fonts silently replace (≥ × ± µ − ° α …). */
  symbolChars: z.number(),
  /** Superscript and subscript digits: citation markers and exponents the text layer used to flatten. */
  scriptChars: z.number(),
  /** U+FFFD replacement characters: glyphs the text layer could not decode at all. */
  undecodedChars: z.number(),
  /** "pro- tein" residues: a line-end hyphen that was not rejoined. */
  hyphenBreaks: z.number(),
});
export type ExtractionSide = z.infer<typeof extractionSideSchema>;

export const extractionDiffSchema = z.object({
  before: extractionSideSchema,
  after: extractionSideSchema,
  /** Share of the new text paragraphs that already existed verbatim (whitespace-insensitive). */
  unchangedShare: z.number(),
});
export type ExtractionDiff = z.infer<typeof extractionDiffSchema>;

export interface ExtractedContent {
  objectType: string;
  content: string;
}

const SYMBOL_CHARS = /[≥≤±×µμ−–—°′″→←↔≈≠∼αβγδεζηθκλνπρστφχψωΓΔΘΛΣΦΨΩ∞√∑∫·•‰†‡]/g;
const SCRIPT_CHARS = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺₀₁₂₃₄₅₆₇₈₉]/g;
const UNDECODED = /�/g;
const HYPHEN_BREAK = /\b[a-z]{2,}- [a-z]{2,}\b/g;

export function summarizeExtraction(items: ExtractedContent[]): ExtractionSide {
  const side: ExtractionSide = {
    objects: items.length,
    textObjects: 0,
    tableObjects: 0,
    chars: 0,
    symbolChars: 0,
    scriptChars: 0,
    undecodedChars: 0,
    hyphenBreaks: 0,
  };
  for (const item of items) {
    if (item.objectType === "text") side.textObjects++;
    if (item.objectType === "table") side.tableObjects++;
    side.chars += item.content.length;
    side.symbolChars += item.content.match(SYMBOL_CHARS)?.length ?? 0;
    side.scriptChars += item.content.match(SCRIPT_CHARS)?.length ?? 0;
    side.undecodedChars += item.content.match(UNDECODED)?.length ?? 0;
    side.hyphenBreaks += item.content.match(HYPHEN_BREAK)?.length ?? 0;
  }
  return side;
}

function normalizeParagraph(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

export function diffExtraction(before: ExtractedContent[], after: ExtractedContent[]): ExtractionDiff {
  const previous = new Set(before.filter((i) => i.objectType === "text").map((i) => normalizeParagraph(i.content)));
  const current = after.filter((i) => i.objectType === "text").map((i) => normalizeParagraph(i.content));
  const unchanged = current.filter((p) => previous.has(p)).length;
  return {
    before: summarizeExtraction(before),
    after: summarizeExtraction(after),
    unchangedShare: current.length === 0 ? 0 : unchanged / current.length,
  };
}
