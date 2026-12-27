import { familyName } from "@/Lib/Paper/AuthorName";
import { searchFoldedText } from "@/Lib/Paper/MetadataText";

// ICU segments unspaced scripts (Chinese, Japanese) by dictionary, whatever the locale (as BodyPresence).
const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });

/**
 * A query's words, folded the way the searched fields are. Unspaced text is split into words too:
 * "叶酸受体硼中子" is 叶酸 / 受体 / 硼 / 中子 and "SGLT2抑制剂" is sglt2 / 抑制剂, each of which a title
 * may hold apart from the others.
 */
export function searchTerms(query: string | undefined): string[] {
  return [...WORDS.segment(searchFoldedText(query?.trim() ?? ""))]
    .filter((part) => part.isWordLike === true)
    .map((part) => part.segment);
}

/** A run of CJK characters has no word boundaries to start at, so it counts wherever it appears. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * How well a paper answers a query typed to pick it, such as "lin 2011" or "greene sodium": per word,
 * the first author's family name that starts with it counts most, then a co-author's, then the year,
 * then a title word that starts with it, then a match anywhere. People name a paper by its first
 * author and year, and "lin" inside "clinical" says nothing.
 */
export function paperMatchScore(
  terms: readonly string[],
  paper: { authors: readonly string[]; year: number | null; title: string },
): number {
  const families = paper.authors.map((author) => searchFoldedText(familyName(author)));
  const title = searchFoldedText(paper.title);
  const titleWords = title.split(/[^\p{L}\p{N}]+/u);
  return terms.reduce((score, term) => {
    if (families[0]?.startsWith(term) === true) return score + 5;
    if (families.some((family) => family.startsWith(term))) return score + 4;
    if (paper.year != null && String(paper.year) === term) return score + 3;
    if (CJK.test(term) ? title.includes(term) : titleWords.some((word) => word.startsWith(term))) return score + 2;
    return score + 1;
  }, 0);
}
