import { CANONICAL_CITATION_ID_SOURCE } from "../../../../src/Lib/Report/CitationRepair";

export type AnswerCitationPart =
  | { type: "text"; text: string }
  | { type: "citation"; contextId: string; label: string; rank?: number };

/**
 * Canonical ids appear once the backend has remapped the answer: passages ([ctx-…]/[meta-…]) and
 * the records a follow-up cites ([nct-…], [fda-…], [db-…]). While the answer streams (or after a
 * cancel) the model's short per-answer tags ([E7]) are still in the text; their number is the
 * evidence rank, so they resolve through the rank instead.
 */
const CITATION_RE = new RegExp(`\\[((?:ctx|meta)-[A-Za-z0-9_-]+|${CANONICAL_CITATION_ID_SOURCE}|E\\d+)\\]`, "g");

export function splitAnswerCitations(text: string): AnswerCitationPart[] {
  const parts: AnswerCitationPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(CITATION_RE)) {
    const start = match.index;
    if (start == null) continue;
    if (start > cursor) parts.push({ type: "text", text: text.slice(cursor, start) });
    const tag = match[1];
    if (tag == null) continue;
    if (tag.startsWith("E")) parts.push({ type: "citation", contextId: "", label: tag, rank: Number(tag.slice(1)) });
    else parts.push({ type: "citation", contextId: tag, label: tag });
    cursor = start + match[0].length;
  }
  if (cursor < text.length) parts.push({ type: "text", text: text.slice(cursor) });
  return parts;
}
