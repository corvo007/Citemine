/**
 * Shared heuristics for detecting section headings vs substantive content.
 * Used by both:
 *   - Retrieval (post-search filter to remove heading chunks from results)
 *   - Ingestion (ObjectProjection to avoid creating standalone heading views)
 */

/** Numbered section heading: "3. Title", "3.4. Title", "28.3.4.2 Title" (requires at least one dot) */
const SECTION_NUM_RE = /^\d+\.(\d+\.?)*\s/;

/** Sentence-level punctuation (Latin + CJK) — indicates structured prose, not just a heading */
const SENTENCE_PUNCT_RE = /[.!?。！？：]\s|[.!?。！？：]$|:\s/;

/**
 * Heuristic: is this text a section heading rather than substantive content?
 *
 * Combines two signals:
 * - Starts with numbered section prefix (e.g., "3.4. Methods") → strong heading signal
 * - No sentence-level punctuation → no complete sentences → likely a heading
 *
 * A numbered prefix alone is not enough ("10.5 patients were studied." is valid content).
 * A short text without punctuation is likely a heading even without a number prefix.
 */
export function isLikelyHeading(text: string): boolean {
  const trimmed = text.trimStart();
  const hasNumber = SECTION_NUM_RE.test(trimmed);
  const hasSentencePunct = SENTENCE_PUNCT_RE.test(trimmed);

  // Numbered prefix + no sentence punctuation → heading ("3.4. Methods")
  if (hasNumber && !hasSentencePunct) return true;

  // Numbered prefix + has punctuation but very short → still heading ("3.4. Methods.")
  if (hasNumber && trimmed.length < 80) return true;

  // No number but no sentence punctuation + short → unnamed heading ("Polymeric nanoparticles")
  if (!hasSentencePunct && trimmed.length < 150) return true;

  return false;
}
