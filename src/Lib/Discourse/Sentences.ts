/**
 * Sentence boundaries of a passage, with character offsets. The discourse classifier is trained on sentences
 * cut by this function (scripts/discourse-corpus.ts, discourse-export.ts), so a change here changes what the
 * model sees at serving time: retrain or re-validate before touching the rules.
 */

const ABBREV_RE =
  /^(?:Dr|Prof|Mr|Mrs|Ms|Jr|Sr|St|Fig|Figs|Tab|Tabs|Eq|Eqs|Ref|Refs|Sec|Secs|Vol|No|Nos|vs|etc|cf|al|ca|approx|dept|univ|gen|gov|rev|suppl|min|max|wt|vol|mol)\.$/i;

const SCI_ACRONYM_RE = /^(?:[A-Z]\.){2,}$/;

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

export interface SentenceSpan {
  /** The sentence as it stands in the passage, trailing whitespace included. */
  text: string;
  charStart: number;
  charEnd: number;
}

/**
 * Split a passage into sentences that together cover it exactly. A boundary after a scientific abbreviation
 * ("et al.", "Fig.") or an initialism ("U.S.") is not a sentence end.
 */
export function splitSentencesWithOffsets(content: string): SentenceSpan[] {
  if (content.trim().length === 0) return [];

  const spans: SentenceSpan[] = [];
  let buffer = "";
  let bufferStart = 0;

  for (const seg of segmenter.segment(content)) {
    if (buffer.length === 0) bufferStart = seg.index;
    buffer += seg.segment;

    const lastWord = buffer.trimEnd().split(/\s+/).pop() ?? "";
    if (ABBREV_RE.test(lastWord) || SCI_ACRONYM_RE.test(lastWord)) continue;

    spans.push({ text: buffer, charStart: bufferStart, charEnd: bufferStart + buffer.length });
    buffer = "";
  }

  if (buffer.length > 0) spans.push({ text: buffer, charStart: bufferStart, charEnd: bufferStart + buffer.length });
  return spans;
}
