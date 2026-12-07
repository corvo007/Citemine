/**
 * The two lines a section writer and the revision agent still fence their output with.
 *
 * Everything else a reply needs to be read is already in its markdown: the exact heading starts a
 * section and the next heading ends it. Whether the reply finished is the endpoint's stop reason,
 * which says so directly, and a reply it cut off is continued rather than discarded
 * (AgentLoop.finishTruncatedProse). The terminal fences that once stood in for both were asked for
 * before stop reasons were normalized, and all they added by 12-07 was a way to throw away finished
 * prose whose last line the model had simply forgotten to write.
 *
 * HANDOFF_START is a real boundary: one reply carries the section's prose and then the note for the
 * next writer, and only the writer knows where the prose ends. REVISION_SECTION_END is read where
 * the revision agent writes it, to cut a trailing change summary off the last section, and is never
 * required.
 */
export const HANDOFF_START = "HANDOFF_START";
export const REVISION_SECTION_END = "REVISION_SECTION_END";

/** Protocol lines a reader should never see, including the ones runs before 12-07 were asked for. */
const FENCE = new RegExp(
  [
    HANDOFF_START,
    REVISION_SECTION_END,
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
