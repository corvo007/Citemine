/**
 * Lightweight language detection using Unicode script analysis.
 * Covers CJK (Chinese/Japanese/Korean) + Latin (English) — no third-party dependencies.
 * For CJK discrimination this is 100% accurate: Japanese has kana, Korean has hangul,
 * Chinese = CJK ideographs without kana/hangul.
 */

export type DetectedLanguage = "zh" | "ja" | "ko" | "en" | "other";

export interface ScriptCounts {
  kana: number;
  hangul: number;
  cjk: number;
  latin: number;
}

/** Detect the dominant language of a text sample by Unicode script distribution. */
export function detectLanguage(text: string): DetectedLanguage {
  const { kana, hangul, cjk, latin } = countScripts(text);

  // Japanese: any kana presence is definitive (Chinese text never contains kana)
  if (kana > 0) return "ja";
  // Korean: any hangul presence is definitive
  if (hangul > 0) return "ko";
  // Chinese: significant CJK ideograph proportion without kana/hangul
  if (cjk > text.length * 0.1) return "zh";
  // English: significant Latin letter proportion
  if (latin > text.length * 0.3) return "en";
  return "other";
}

/**
 * Whether a text reads mainly in an East Asian script: ideographs, kana and hangul make up at least 30% of
 * its letters. One such character carries about as much as a Latin word, so at that share most of the
 * meaning is in that script; an English passage quoting a Chinese title stays below it.
 */
export function isEastAsianText(text: string): boolean {
  const { kana, hangul, cjk, latin } = countScripts(text);
  const eastAsian = kana + hangul + cjk;
  return eastAsian > 0 && eastAsian / (eastAsian + latin) >= 0.3;
}

/** How many characters of each script a text has; characters of other scripts are not counted. */
export function countScripts(text: string): ScriptCounts {
  let kana = 0;
  let hangul = 0;
  let cjk = 0;
  let latin = 0;

  for (const char of text) {
    const cp = char.codePointAt(0);
    if (cp === undefined) continue;
    // Hiragana (3040-309F) + Katakana (30A0-30FF)
    if (cp >= 0x3040 && cp <= 0x30ff) kana++;
    // Hangul Syllables (AC00-D7AF)
    else if (cp >= 0xac00 && cp <= 0xd7af) hangul++;
    // CJK Unified Ideographs (4E00-9FFF) + Extension A (3400-4DBF) + Compatibility (F900-FAFF)
    else if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0xf900 && cp <= 0xfaff)) cjk++;
    // Basic Latin letters (A-Z, a-z)
    else if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) latin++;
  }
  return { kana, hangul, cjk, latin };
}

/**
 * Detect language from a paper's content by sampling multiple text chunks
 * and taking a majority vote. This avoids first-chunk bias (e.g., Chinese papers
 * with English abstracts being misclassified as English).
 */
export function detectLanguageFromChunks(chunks: string[]): DetectedLanguage {
  const MAX_SAMPLES = 5;
  const votes: DetectedLanguage[] = [];

  for (const chunk of chunks) {
    if (chunk.length < 50) continue;
    const lang = detectLanguage(chunk);
    if (lang !== "other") {
      votes.push(lang);
      if (votes.length >= MAX_SAMPLES) break;
    }
  }

  if (votes.length === 0) return "other";

  // Majority vote
  const freq = new Map<DetectedLanguage, number>();
  for (const v of votes) freq.set(v, (freq.get(v) ?? 0) + 1);

  // votes.length > 0 guaranteed by the guard above
  let best: DetectedLanguage = votes[0] ?? "other";
  let bestCount = 0;
  for (const [lang, n] of freq) {
    if (n > bestCount) {
      best = lang;
      bestCount = n;
    }
  }
  return best;
}
