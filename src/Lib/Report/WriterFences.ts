/**
 * The one active protocol fence a section writer still emits in its output.
 *
 * Everything else a reply needs to be read is already in its markdown: the exact heading starts a
 * section and the next heading ends it. Whether the reply finished is the endpoint's stop reason,
 * which says so directly, and a reply it cut off is continued rather than discarded
 * (AgentLoop.finishTruncatedProse). Terminal fences and multi-section revision boundaries were
 * retired (12-07 / 12-08 per-section revision refactor); their literals stay in `FENCE` only so
 * `withoutWriterFences` continues cleaning historical texts.
 *
 * HANDOFF_START is a real boundary: one reply carries the section's prose and then the note for the
 * next writer, and only the writer knows where the prose ends.
 */
export const HANDOFF_START = "HANDOFF_START";

/** Protocol lines a reader should never see, including the ones retired runs were asked for. */
const FENCE = new RegExp(
  [
    HANDOFF_START,
    "REVISION_SECTION_END",
    "SECTION_PROSE_START",
    "SECTION_PROSE_END",
    "HANDOFF_END",
    "ABSTRACT_END",
    "AVAILABILITY_END",
  ].join("|"),
  "gu",
);

/** An agent's text as a reader sees it: without the fences, and without the blank lines they leave. */
export function withoutWriterFences(text: string): string {
  return text
    .replace(FENCE, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}
