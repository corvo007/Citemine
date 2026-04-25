/**
 * Normalize language codes from search providers to ISO 639-1 (2-letter) form.
 *
 * Different providers use different conventions:
 *   - Europe PMC / PubMed: ISO 639-2 (3-letter, e.g. "eng")
 *   - OpenAlex / CrossRef: ISO 639-1 (2-letter, e.g. "en")
 *   - Some sources include locale suffix: "en-US", "zh-CN"
 *
 * We canonicalize to ISO 639-1 so DB-level comparisons work consistently with
 * the heuristic fallback (`Lib/LanguageDetect.ts` returns "zh"/"ja"/"ko"/"en").
 */

const ISO_639_2_TO_1: Record<string, string> = {
  // CJK
  chi: "zh",
  zho: "zh",
  jpn: "ja",
  kor: "ko",
  // Major European languages (covers majority of non-English biomed papers)
  eng: "en",
  fre: "fr",
  fra: "fr",
  ger: "de",
  deu: "de",
  spa: "es",
  ita: "it",
  por: "pt",
  rus: "ru",
  nld: "nl",
  dut: "nl",
  pol: "pl",
  swe: "sv",
  dan: "da",
  nor: "no",
  fin: "fi",
  cze: "cs",
  ces: "cs",
  hun: "hu",
  gre: "el",
  ell: "el",
  tur: "tr",
  // Other commonly encountered
  ara: "ar",
  heb: "he",
  hin: "hi",
  vie: "vi",
  tha: "th",
};

/**
 * Convert a provider-supplied language string to ISO 639-1.
 * Returns null when input is empty or unrecognized.
 */
export function normalizeLanguageCode(lang: string | null | undefined): string | null {
  if (lang == null) return null;
  const trimmed = lang.trim().toLowerCase();
  if (trimmed.length === 0) return null;

  // Strip locale suffix: "en-US" → "en", "zh-CN" → "zh"
  const base = trimmed.split(/[-_]/)[0] ?? "";
  if (base.length === 0) return null;

  // 3-letter ISO 639-2 → 2-letter ISO 639-1
  if (base.length === 3 && ISO_639_2_TO_1[base] != null) {
    return ISO_639_2_TO_1[base] ?? null;
  }

  // Already 2-letter ISO 639-1
  if (/^[a-z]{2}$/.test(base)) return base;

  // Unknown format
  return null;
}
