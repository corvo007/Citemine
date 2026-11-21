/**
 * Input text normalization and sanitization utilities.
 */

/**
 * Collapses accidental multi-paste repetitions in user query inputs.
 * When a user accidentally pastes the same phrase or paragraph 3+ times in a row,
 * this folds the repetition down to a single instance while leaving legitimate
 * multi-paragraph prompts and experimental memos intact.
 */
export function collapseRepeatedPaste(input: string): string {
  let text = input.trim();
  // Match repeated spans of at least 15 characters that repeat consecutively >= 2 more times (>= 3 times total).
  const pattern = /(.{15,}?)(?:\s*\1){2,}/su;
  for (let i = 0; i < 10; i++) {
    const next = text.replace(pattern, "$1");
    if (next === text) break;
    text = next;
  }
  return text;
}
