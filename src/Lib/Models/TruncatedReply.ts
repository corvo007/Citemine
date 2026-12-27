/**
 * Finishing a reply the endpoint ended at its output limit.
 *
 * What a model may write in one reply is capped by the serving endpoint, and the cap is the
 * endpoint's, not the model's: the same model name returned 15,249 tokens in one step on 2026-12-03
 * and stopped at exactly 8,192 on 2026-12-07. Discarding a truncated reply throws away everything
 * it did write and regenerates it, so a long section can never complete. Instead the text already
 * written is kept and the rest is asked for.
 *
 * The seam is the whole difficulty. A cut lands wherever the counter ran out — inside a table row,
 * a list item, an `[E12` citation tag — so the kept text is trimmed back to the last line break and
 * the model resumes at the start of a line. In generated markdown a line is a block: a paragraph, a
 * table row, a list item, a heading. Only the line being written is rewritten, and a cut inside a
 * long table costs that one row rather than the whole table.
 */

/** How far back to look for a line break before giving up and resuming mid-sentence. */
const RESUME_LOOKBACK_CHARS = 4_000;
/** How much of the kept text to quote so the model can see where to resume. */
const RESUME_TAIL_CHARS = 400;
/** Overlap shorter than this is more likely a coincidence than a repetition. */
const MIN_OVERLAP_CHARS = 24;
/** A repetition longer than this is not what the continuation was asked for. */
const MAX_OVERLAP_CHARS = 2_000;

export interface ResumePoint {
  /** The truncated text up to a boundary the continuation can follow cleanly. */
  kept: string;
  /** The end of `kept`, quoted to the model so it resumes in the right place. */
  tail: string;
  /** False when no line break was found and the model must resume mid-sentence. */
  atLineStart: boolean;
}

/** Where a continuation should pick up: the start of the last complete line, else the cut itself. */
export function resumePoint(text: string): ResumePoint {
  const from = Math.max(0, text.length - RESUME_LOOKBACK_CHARS);
  const lineBreak = text.lastIndexOf("\n");
  const atLineStart = lineBreak >= from && lineBreak > 0;
  const kept = atLineStart ? text.slice(0, lineBreak + 1) : text;
  return { kept, tail: kept.trimEnd().slice(-RESUME_TAIL_CHARS), atLineStart };
}

/**
 * The continuation with any repetition of the kept text removed, longest match first. A model given
 * the end of its own reply often restates part of it before carrying on.
 */
export function stripRepeatedPrefix(kept: string, continuation: string): string {
  const keptEnd = kept.trimEnd();
  const added = continuation.replace(/^\s+/u, "");
  const longest = Math.min(MAX_OVERLAP_CHARS, keptEnd.length, added.length);
  for (let length = longest; length >= MIN_OVERLAP_CHARS; length--) {
    if (added.startsWith(keptEnd.slice(keptEnd.length - length))) return added.slice(length).replace(/^\s+/u, "");
  }
  return added;
}

/**
 * The kept text and its continuation as one reply. `kept` already ends at the boundary they were
 * split on — a line break, or the cut itself when there was none — so they meet without a separator.
 */
export function joinContinuation(resume: ResumePoint, continuation: string): string {
  const added = stripRepeatedPrefix(resume.kept, continuation);
  return added.length > 0 ? `${resume.kept}${added}` : resume.kept;
}
