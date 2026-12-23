import { createHash } from "node:crypto";
import { normalizedFamilyName } from "@/Lib/Paper/AuthorName";
import { plainMetadataText } from "@/Lib/Paper/MetadataText";
import type { NormalizedPaper } from "@/Types/Retrieval";

const PLACEHOLDER_METADATA =
  /^(?:unknown(?:\s+(?:author|journal))?|(?:author|journal)\s+unknown|n\/?a|not\s+available|null|undefined|-+)$/iu;

export function isMissingMetadataString(value: string | null | undefined): boolean {
  if (value == null) return true;
  const normalized = value.trim();
  return normalized.length === 0 || PLACEHOLDER_METADATA.test(normalized);
}

export function normalizeMetadataString(value: string | null | undefined): string | null {
  return value == null || isMissingMetadataString(value) ? null : value.trim();
}

export function normalizeMetadataAuthors(authors: readonly string[] | null | undefined): string[] {
  return (authors ?? []).map((author) => author.trim()).filter((author) => !isMissingMetadataString(author));
}

/**
 * A title reduced to its lowercase letters and digits, for matching one paper across sources; null
 * when missing or too short to tell papers apart. Markup and character references are not part of
 * the title: "&lt;i&gt;in vivo&lt;/i&gt;" matches "in vivo".
 */
export function normalizedTitleKey(title: string | null | undefined): string | null {
  if (title == null || title.length === 0) return null;
  const norm = plainMetadataText(title)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return norm.length < 10 ? null : norm;
}

/** Publishers mark a retracted article's title ("RETRACTED:", "RETRACTED ARTICLE:") and title its notice "Retraction: …". */
const RETRACTION_TITLE = /^\s*(?:retracted(?:\s+article)?|retraction(?:\s+note)?|notice\s+of\s+retraction)\s*[:：]/iu;

/**
 * Whether a title marks a retracted article or its retraction notice: for sources with no retraction
 * flag of their own (S2, CrossRef, PubMed search), and for OpenAlex records it has not flagged.
 */
export function retractedByTitle(title: string | null | undefined): boolean {
  return title != null && RETRACTION_TITLE.test(title);
}

/** Words two versions of one title gain or lose without becoming another paper. */
const TITLE_FILLER_WORDS = new Set(["a", "an", "the", "and", "of"]);

/**
 * A title reduced for telling at search time whether two records are one work: its words in lowercase,
 * without articles, "and" or "of", and without a final "s" (not "ss"). A preprint and its journal version
 * often differ that much: "scGPT: Towards Building a Foundation Model…" and "scGPT: toward building a
 * foundation model…" both took places in one top ten (11-10). Null when too short to tell papers apart.
 * Looser than `normalizedTitleKey`, which the stored title fingerprints are made from and stays as it is;
 * a title match also needs a first author both records can share (`isSameWork`, `dedup`).
 */
export function workTitleKey(title: string | null | undefined): string | null {
  if (title == null || title.length === 0) return null;
  const key = plainMetadataText(title)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0 && !TITLE_FILLER_WORDS.has(word))
    .map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word))
    .join("");
  return key.length < 10 ? null : key;
}

/** Normalized lowercase family name of the first non-placeholder author, or null when unavailable. */
export function firstAuthorFamilyKey(authors: readonly string[] | null | undefined): string | null {
  const first = normalizeMetadataAuthors(authors)[0];
  if (first == null) return null;
  const key = normalizedFamilyName(plainMetadataText(first));
  return key.length > 0 ? key : null;
}

/**
 * Whether two author lists can belong to one paper: either is unknown, or their first authors share
 * the same family name. Sources write one author as "Eun Chul Cho", "Cho EC", or "Cho, Eun Chul".
 */
export function sameFirstAuthor(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const left = firstAuthorFamilyKey(a);
  const right = firstAuthorFamilyKey(b);
  return left == null || right == null || left === right;
}

/**
 * Whether two records are one work, by the rule dedup applies: the same DOI, or the same title with a
 * first author both can share (a preprint and its journal version carry different DOIs). The
 * co-citation path and the citation-count lookups match by it too; a title alone took one paper for
 * another whenever two shared a title (11-10 review).
 */
export function isSameWork(
  a: Pick<NormalizedPaper, "doi" | "title" | "authors">,
  b: Pick<NormalizedPaper, "doi" | "title" | "authors">,
): boolean {
  if (a.doi != null && b.doi != null && a.doi.toLowerCase() === b.doi.toLowerCase()) return true;
  const key = workTitleKey(a.title);
  return key != null && key === workTitleKey(b.title) && sameFirstAuthor(a.authors, b.authors);
}

/**
 * Of two records of one work under different DOIs (a preprint and its journal version, two preprint
 * versions, a Cochrane review and its update), whether `candidate` should stand for it: the published
 * version, then the later, then the more cited. A Cochrane update keeps the title and first author
 * while the version it replaces has gathered more citations, so citations alone kept the outdated one.
 * The merged record keeps the higher citation count either way (`dedup`).
 */
export function prefersVersion(
  candidate: Pick<NormalizedPaper, "paperType" | "year" | "citationCount">,
  current: Pick<NormalizedPaper, "paperType" | "year" | "citationCount">,
): boolean {
  const published = (p: Pick<NormalizedPaper, "paperType">) => p.paperType !== "preprint";
  if (published(candidate) !== published(current)) return published(candidate);
  if (candidate.year != null && current.year != null && candidate.year !== current.year)
    return candidate.year > current.year;
  return (candidate.citationCount ?? 0) > (current.citationCount ?? 0);
}

/**
 * Compute a title-based fingerprint for cross-source dedup.
 * Hash of normalized title (lowercase, strip non-alphanumeric) + first author family name.
 * Returns null if title is missing/empty or too short.
 */
export function computeTitleFingerprint(
  title: string | null | undefined,
  authors: readonly string[] | undefined,
): string | null {
  const norm = normalizedTitleKey(title);
  if (norm == null) return null;
  const firstAuthor = firstAuthorFamilyKey(authors) ?? "";
  return createHash("sha256").update(`${norm}:${firstAuthor}`).digest("hex").slice(0, 24);
}
