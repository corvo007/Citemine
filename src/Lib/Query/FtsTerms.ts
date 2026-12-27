/**
 * FTS5 OR-term extraction: strips high-frequency English stopwords and caps oversized term lists
 * so pasted paragraphs or long questions cannot synchronously stall SQLite FTS5 BM25 ranking.
 */

/** Maximum distinct terms joined with OR in a single FTS5 MATCH clause. */
export const MAX_FTS_OR_TERMS = 16;

const ENGLISH_STOPWORDS = new Set([
  "a",
  "about",
  "above",
  "after",
  "again",
  "against",
  "all",
  "also",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "because",
  "been",
  "before",
  "being",
  "below",
  "between",
  "both",
  "but",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "doing",
  "down",
  "during",
  "each",
  "few",
  "for",
  "from",
  "further",
  "had",
  "has",
  "have",
  "having",
  "he",
  "her",
  "here",
  "hers",
  "herself",
  "him",
  "himself",
  "his",
  "how",
  "however",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "itself",
  "just",
  "may",
  "me",
  "might",
  "more",
  "most",
  "must",
  "my",
  "myself",
  "no",
  "nor",
  "not",
  "now",
  "of",
  "off",
  "on",
  "once",
  "only",
  "or",
  "other",
  "our",
  "ours",
  "ourselves",
  "out",
  "over",
  "own",
  "same",
  "shall",
  "she",
  "should",
  "so",
  "some",
  "such",
  "than",
  "that",
  "the",
  "their",
  "theirs",
  "them",
  "themselves",
  "then",
  "there",
  "therefore",
  "these",
  "they",
  "this",
  "those",
  "though",
  "through",
  "thus",
  "to",
  "too",
  "under",
  "until",
  "up",
  "very",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "whereas",
  "whether",
  "which",
  "while",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
  "yours",
  "yourself",
  "yourselves",
]);

const EDGE_PUNCTUATION = /^[\s.,;:!?()[\]{}"'“”‘’«»<>]+|[\s.,;:!?()[\]{}"'“”‘’«»<>]+$/gu;

/** Heuristic specificity score for capping oversized queries: prefer longer/alphanumeric scientific terms. */
function termSpecificity(term: string): number {
  let score = term.length;
  if (/\d/u.test(term)) score += 4;
  if (/[-/]/u.test(term)) score += 3;
  if (/[A-Z]/u.test(term.slice(1))) score += 3;
  return score;
}

/**
 * Extract FTS5-quoted terms for an OR clause from a free-text phrase:
 * 1. Trims edge punctuation and deduplicates case-insensitively.
 * 2. Drops English stopwords (falling back to raw terms only if every word was a stopword).
 * 3. Caps at `maxTerms` by keeping the most specific terms when the input exceeds the cap.
 */
export function extractFtsOrTerms(phrase: string, maxTerms = MAX_FTS_OR_TERMS): string[] {
  const seen = new Set<string>();
  const rawTerms: string[] = [];
  for (const token of phrase.trim().split(/\s+/u)) {
    const cleaned = token.replace(EDGE_PUNCTUATION, "");
    if (cleaned.length === 0) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rawTerms.push(cleaned);
  }
  if (rawTerms.length === 0) return [];

  const nonStop = rawTerms.filter((t) => !ENGLISH_STOPWORDS.has(t.toLowerCase()));
  const pool = nonStop.length > 0 ? nonStop : rawTerms;

  let selected = pool;
  if (pool.length > maxTerms) {
    selected = [...pool]
      .map((term, index) => ({ term, index, score: termSpecificity(term) }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, maxTerms)
      .sort((a, b) => a.index - b.index)
      .map((entry) => entry.term);
  }

  return selected.map((w) => `"${w.replace(/"/g, '""')}"`);
}
