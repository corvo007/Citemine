import type { IngestionMetadata, NormalizedPaper } from "@/Types/Retrieval";

/** Project a search-provider record onto the ingestion metadata contract (null → absent). */
export function paperToIngestionMetadata(paper: NormalizedPaper): IngestionMetadata {
  return {
    title: paper.title,
    doi: paper.doi ?? undefined,
    authors: paper.authors,
    year: paper.year ?? undefined,
    journal: paper.journal ?? undefined,
    abstract: paper.abstract ?? undefined,
    citationCount: paper.citationCount ?? undefined,
    isRetracted: paper.isRetracted || undefined,
    s2Id: paper.s2Id,
    pdfUrl: paper.pdfUrl ?? undefined,
    landingPageUrl: paper.landingPageUrl ?? undefined,
    publisherDomain: paper.publisherDomain ?? undefined,
    volume: paper.volume ?? undefined,
    issue: paper.issue ?? undefined,
    pages: paper.pages ?? undefined,
    paperType: paper.paperType ?? undefined,
    isOpenAccess: paper.isOpenAccess ?? undefined,
    publisher: paper.publisher ?? undefined,
    pmid: paper.pmid ?? undefined,
    pmcid: paper.pmcid ?? undefined,
    arxivId: paper.arxivId ?? undefined,
    primaryCategory: paper.primaryCategory ?? undefined,
    impactFactor: paper.quality?.impactFactor ?? undefined,
    sciQuartile: paper.quality?.sciQuartile ?? undefined,
    language: paper.language ?? undefined,
    sources: paper.sources != null && paper.sources.length > 0 ? paper.sources : undefined,
  };
}
