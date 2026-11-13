/**
 * src/Services/Discourse/DiscourseSentenceSplitter.ts — High-precision academic sentence
 * segmenter with exact character offset tracking and discrete position formatting.
 */

const ABBREV_RE =
  /^(?:Dr|Prof|Mr|Mrs|Ms|Jr|Sr|St|Fig|Figs|Tab|Tabs|Eq|Eqs|Ref|Refs|Sec|Secs|Vol|No|Nos|vs|etc|cf|al|ca|approx|dept|univ|gen|gov|rev|suppl|min|max|wt|vol|mol)\.$/i;

const SCI_ACRONYM_RE = /^(?:[A-Z]\.){2,}$/;

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

export interface DiscourseSentenceSpan {
  sentenceIdx: number;
  text: string;
  charStart: number;
  charEnd: number;
  quintile: number; // 1..5
  docRelPos: number; // 0.0..1.0
  formattedText: string; // [POS_15] [Q2] <text>
}

export function formatPosToken(docRelPos: number): string {
  const binIdx = Math.min(95, Math.max(0, Math.round(docRelPos * 20) * 5));
  return `[POS_${binIdx.toString().padStart(2, "0")}]`;
}

/**
 * Split paragraph content into sentences while preserving exact character offsets
 * and guarding against academic abbreviations (e.g. 'et al.', 'Fig. 2', 'p < 0.05').
 */
export function splitSentencesWithOffsets(
  content: string,
  options: {
    startSentenceIdx?: number;
    docRelPos?: number;
    quintile?: number;
  } = {},
): DiscourseSentenceSpan[] {
  if (content.trim().length === 0) return [];

  const segments = [...segmenter.segment(content)];
  const rawSpans: Array<{ text: string; charStart: number; charEnd: number }> = [];

  let buffer = "";
  let bufferStart = 0;

  for (const seg of segments) {
    if (buffer.length === 0) bufferStart = seg.index;
    buffer += seg.segment;

    const trimmed = buffer.trimEnd();
    const lastWord = trimmed.split(/\s+/).pop() ?? "";

    // If segment ends with a known scientific abbreviation, don't cut yet; continue buffering
    if (ABBREV_RE.test(lastWord) || SCI_ACRONYM_RE.test(lastWord)) {
      continue;
    }

    rawSpans.push({
      text: buffer,
      charStart: bufferStart,
      charEnd: bufferStart + buffer.length,
    });
    buffer = "";
  }

  if (buffer.length > 0) {
    rawSpans.push({
      text: buffer,
      charStart: bufferStart,
      charEnd: bufferStart + buffer.length,
    });
  }

  const baseIdx = options.startSentenceIdx ?? 0;
  const relPos = options.docRelPos ?? 0.5;
  const q = options.quintile ?? Math.min(5, Math.max(1, Math.floor(relPos * 5) + 1));
  const posToken = formatPosToken(relPos);
  const qToken = `[Q${q}]`;

  return rawSpans.map((span, idx) => ({
    sentenceIdx: baseIdx + idx,
    text: span.text,
    charStart: span.charStart,
    charEnd: span.charEnd,
    quintile: q,
    docRelPos: relPos,
    formattedText: `${posToken} ${qToken} ${span.text.trim()}`,
  }));
}
