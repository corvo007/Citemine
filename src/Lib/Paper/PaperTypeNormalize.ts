/**
 * Normalize paper type strings from search providers to a canonical set.
 *
 * Providers use wildly different conventions for the same concept:
 *   - S2:       PascalCase ("JournalArticle", "MetaAnalysis")
 *   - OpenAlex: lowercase  ("article", "review", "preprint")
 *   - PubMed:   Title Case ("Journal Article") or JATS kebab ("research-article")
 *   - CrossRef: kebab-case ("journal-article", "posted-content")
 *   - ArXiv:    hardcoded  ("preprint")
 *
 * Canonical values: article, review, preprint, conference, meta-analysis,
 * case-report, clinical-trial, editorial, letter, book, book-chapter,
 * dataset, other.
 */

export const PAPER_TYPES = [
  "article",
  "review",
  "preprint",
  "conference",
  "meta-analysis",
  "case-report",
  "clinical-trial",
  "editorial",
  "letter",
  "book",
  "book-chapter",
  "dataset",
  "other",
] as const;

const PAPER_TYPE_MAP: Record<string, string> = {
  // article
  journalarticle: "article",
  "journal article": "article",
  "journal-article": "article",
  "research-article": "article",
  article: "article",

  // review
  review: "review",
  "review-article": "review",
  "systematic review": "review",
  "scoping review": "review",

  // preprint
  preprint: "preprint",
  "posted-content": "preprint",

  // conference
  conference: "conference",
  "proceedings-article": "conference",
  "conference proceedings": "conference",
  "meeting-report": "conference",

  // meta-analysis
  metaanalysis: "meta-analysis",
  "meta-analysis": "meta-analysis",
  "network meta-analysis": "meta-analysis",

  // case-report
  casereport: "case-report",
  "case reports": "case-report",
  "case-report": "case-report",

  // clinical-trial
  clinicaltrial: "clinical-trial",
  "clinical trial": "clinical-trial",
  "randomized controlled trial": "clinical-trial",
  "controlled clinical trial": "clinical-trial",

  // editorial
  editorial: "editorial",

  // letter
  lettersandcomments: "letter",
  letter: "letter",
  comment: "letter",
  "article-commentary": "letter",

  // book
  book: "book",

  // book-chapter
  booksection: "book-chapter",
  "book-chapter": "book-chapter",
  "book-section": "book-chapter",

  // dataset
  dataset: "dataset",
  "data-paper": "dataset",

  // retraction / erratum → other (rare, but shouldn't map to article)
  retraction: "other",
  erratum: "other",
  "published erratum": "other",
  "retraction of publication": "other",
  "expression of concern": "other",
  "expression-of-concern": "other",
};

export function normalizePaperType(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const key = raw.trim().toLowerCase();
  if (key.length === 0) return null;
  return PAPER_TYPE_MAP[key] ?? "other";
}
