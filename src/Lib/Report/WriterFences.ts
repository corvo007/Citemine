/**
 * The lines a section writer and the revision agent fence their output with: the prompts ask for
 * them, the writer parses its sections and handoffs by them. They are the protocol, not the prose,
 * so the run page's timeline, which streams the agents' text as written, leaves them out.
 */
export const SECTION_PROSE_START = "SECTION_PROSE_START";
export const SECTION_PROSE_END = "SECTION_PROSE_END";
export const HANDOFF_START = "HANDOFF_START";
export const HANDOFF_END = "HANDOFF_END";
export const REVISION_SECTION_END = "REVISION_SECTION_END";

// Models sometimes write two fences on one line ("SECTION_PROSE_ENDHANDOFF_START").
const FENCE = new RegExp(
  [SECTION_PROSE_START, SECTION_PROSE_END, HANDOFF_START, HANDOFF_END, REVISION_SECTION_END].join("|"),
  "gu",
);

/** An agent's text as a reader sees it: without the fences, and without the blank lines they leave. */
export function withoutWriterFences(text: string): string {
  return text
    .replace(FENCE, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}
