import type { PaperMention, PaperMetadata } from "@/Lib/Api/Types";
import { familyName } from "../../../../src/Lib/Paper/AuthorName";

/** Most papers one question may cite; the backend refuses more (MAX_PAPER_MENTIONS). */
export const MAX_MENTIONS = 10;

/** A paper picked in the box: what the request sends, and the title its chip shows. */
export interface PickedPaper extends PaperMention {
  title: string;
}

/** An @ being typed: where it starts in the text and what follows it up to the caret. */
export interface MentionTrigger {
  start: number;
  query: string;
}

/**
 * `@label` as a whole mention: not followed by a letter or digit, so "@Kotit 2023" does not match
 * inside "@Kotit 2023a".
 */
function mentionPattern(label: string, flags = "u"): RegExp {
  return new RegExp(`@${label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?![\\p{L}\\p{N}])`, flags);
}

/** The query after @ stops here: a mention is a few words, not a sentence. */
const MAX_QUERY_CHARS = 40;

/**
 * The @ the caret is typing after, or null. The @ starts the text or follows a space or a non-Latin
 * character (Chinese text has no spaces), so an email address does not open the panel; text that
 * already reads as a picked mention (`labels`) does not either.
 */
export function findTrigger(text: string, caret: number, labels: readonly string[]): MentionTrigger | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf("@");
  if (start < 0) return null;
  const previous = start > 0 ? before[start - 1] : undefined;
  if (previous != null && /[A-Za-z0-9._%+-]/u.test(previous)) return null;
  const query = before.slice(start + 1);
  if (query.length > MAX_QUERY_CHARS || /[\n@]/u.test(query)) return null;
  // A picked mention stays put while the caret moves through it; edit its text and it can be picked again.
  const after = text.slice(start);
  if (labels.some((label) => mentionPattern(label, "uy").test(after))) return null;
  return { start, query };
}

/** The text with the typed `@query` replaced by `@label` and one space after it, and where the caret goes. */
export function insertMention(
  text: string,
  trigger: MentionTrigger,
  caret: number,
  label: string,
): { text: string; caret: number } {
  const rest = text.slice(caret);
  const inserted = rest.startsWith(" ") ? `@${label}` : `@${label} `;
  return { text: text.slice(0, trigger.start) + inserted + rest, caret: trigger.start + `@${label} `.length };
}

/**
 * What the question calls a paper: its first author's family name and year ("Greene 2022"), or the
 * start of its title when no author is known; a letter tells apart two papers that would share one.
 */
export function mentionLabel(paper: PaperMetadata, taken: readonly PickedPaper[]): string {
  const family = familyName(paper.authors[0] ?? "");
  const titleStart = paper.title.split(/\s+/u).slice(0, 3).join(" ").slice(0, 30);
  const base = family.length > 0 ? (paper.year > 0 ? `${family} ${paper.year}` : family) : titleStart;
  const others = new Set(taken.filter((item) => item.paperId !== paper.paperId).map((item) => item.label));
  if (!others.has(base)) return base;
  for (const letter of "abcdefghijklmnopqrstuvwxyz") {
    if (!others.has(`${base}${letter}`)) return `${base}${letter}`;
  }
  return `${base} (${paper.paperId})`;
}

/** The picked papers the text still cites, once each: deleting `@label` from the text drops its paper. */
export function activeMentions(text: string, picked: readonly PickedPaper[]): PickedPaper[] {
  const seen = new Set<string>();
  return picked.filter((item) => {
    if (seen.has(item.paperId) || !mentionPattern(item.label).test(text)) return false;
    seen.add(item.paperId);
    return true;
  });
}

/** The text without a mention (and the space after it). */
export function removeMention(text: string, label: string): string {
  return text.replace(new RegExp(`${mentionPattern(label).source} ?`, "gu"), "");
}
