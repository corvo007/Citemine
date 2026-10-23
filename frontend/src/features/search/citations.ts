export type AnswerCitationPart =
  | { type: "text"; text: string }
  | { type: "citation"; contextId: string; label: string };

const CITATION_RE = /\[((?:ctx|meta)-[A-Za-z0-9_-]+)\]/g;

export function splitAnswerCitations(text: string): AnswerCitationPart[] {
  const parts: AnswerCitationPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(CITATION_RE)) {
    const start = match.index;
    if (start == null) continue;
    if (start > cursor) parts.push({ type: "text", text: text.slice(cursor, start) });
    const contextId = match[1];
    if (contextId == null) continue;
    parts.push({ type: "citation", contextId, label: contextId });
    cursor = start + match[0].length;
  }
  if (cursor < text.length) parts.push({ type: "text", text: text.slice(cursor) });
  return parts;
}
