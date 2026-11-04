import { createHash } from "node:crypto";
import { metadataFallbackSchema, sseEvidenceEventSchema, type MetadataFallback } from "@/Types/Query";
import type { NormalizedPaper } from "@/Types/Retrieval";

/** The same abstract fallback used by a quick-search answer and its follow-ups. */
export function metadataFallbackFromPaper(
  paper: NormalizedPaper,
  rank: number,
  keywordScore: number,
): MetadataFallback | null {
  if (paper.abstract == null || paper.abstract.length === 0) return null;
  return metadataFallbackSchema.parse({
    title: paper.title,
    abstract: paper.abstract,
    authors: paper.authors,
    year: paper.year,
    journal: paper.journal,
    doi: paper.doi,
    rank,
    keywordScore,
    qualityTier: paper.quality?.tier ?? null,
  });
}

/** Existing quick-search eligibility: enough keyword matches or a top/high-quality source. */
export function isWorthyMetadataFallback(fallback: MetadataFallback): boolean {
  return fallback.keywordScore >= 3 || (fallback.qualityTier != null && fallback.qualityTier <= 2);
}

export function abstractSourceKey(source: { doi: string | null; title: string }): string {
  return source.doi != null ? `doi:${source.doi.trim().toLowerCase()}` : `title:${source.title.trim().toLowerCase()}`;
}

/** Stable within a thread, distinct from the quick answer's numeric meta ids. */
export function abstractContextId(source: MetadataFallback): string {
  return `meta-${createHash("sha256").update(abstractSourceKey(source)).digest("hex").slice(0, 12)}`;
}

/** An abstract is an explicit source with its own title, authors and locator, never a full-text claim. */
export function formatAbstractEvidence(fallback: MetadataFallback): string {
  const byline = [fallback.authors.join(", "), fallback.journal, fallback.year].filter(Boolean).join(" | ");
  const locator = fallback.doi != null ? `\nDOI: https://doi.org/${fallback.doi}` : "";
  return `${fallback.title}\n${byline}${locator}\n[Abstract only; full text not read]\n${fallback.abstract}`;
}

/** Preserve the quick answer's evidence-card shape, including the DOI link and full-text badge. */
export function buildAbstractEvidence(fallback: MetadataFallback, contextId: string, rank: number) {
  return sseEvidenceEventSchema.parse({
    contextId,
    rank,
    paperId: null,
    summary: `[Abstract only] ${fallback.abstract}`,
    score: 0,
    sourceText: fallback.abstract,
    objectType: "text",
    pageNum: null,
    docTitle: fallback.title,
    docAuthors: fallback.authors.length > 0 ? fallback.authors : null,
    docYear: fallback.year,
    docJournal: fallback.journal,
    docDoi: fallback.doi,
    pdfUrl: null,
    fulltextSource: "abstract_only",
    fullTextAvailable: false,
    externalUrl: fallback.doi != null ? `https://doi.org/${fallback.doi}` : null,
    media: [],
  });
}
