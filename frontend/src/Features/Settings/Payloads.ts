import type {
  IngestionBody,
  JournalQualityConfig,
  OcrConfig,
  OnlineSearchConfig,
  RetrievalBody,
  RetrievalConfig,
  SearchBody,
} from "@/Lib/Api/Types";

/** The Online search section: sources and acquisition, plus the contact email and journal quality online lookups use. */
export function buildSearchBody(
  onlineSearch: OnlineSearchConfig,
  contactEmail: string,
  journalQuality: JournalQualityConfig,
): SearchBody {
  return {
    searchProviders: onlineSearch.searchProviders,
    pdfSourceProviders: onlineSearch.pdfSourceProviders,
    downloadProviders: onlineSearch.downloadProviders,
    fullTextProviders: onlineSearch.fullTextProviders,
    fullText: onlineSearch.fullText,
    referenceProviders: onlineSearch.referenceProviders,
    maxResults: onlineSearch.maxResults,
    overFetchMultiplier: onlineSearch.overFetchMultiplier,
    targetIngested: onlineSearch.targetIngested,
    initialConcurrency: onlineSearch.initialConcurrency,
    maxConcurrency: onlineSearch.maxConcurrency,
    stallThresholdMs: onlineSearch.stallThresholdMs,
    topCandidates: onlineSearch.topCandidates,
    acquisitionMode: onlineSearch.acquisitionMode,
    s2Recommendations: onlineSearch.s2Recommendations,
    contactEmail,
    journalQuality,
  };
}

/** The Local recall section: fusion weights, candidate limits, how many passages an answer reads and the judge's concurrency. */
export function buildRetrievalBody(retrieval: RetrievalConfig): RetrievalBody {
  const { ftsWeight, annWeight, rrfK, maxCandidates, minRerankScore, answerPassages, judgeConcurrency } = retrieval;
  return { retrieval: { ftsWeight, annWeight, rrfK, maxCandidates, minRerankScore, answerPassages, judgeConcurrency } };
}

/** The Ingestion & extraction section: OCR plus the indexing threshold and image skipping stored under retrieval. */
export function buildIngestionBody(ocr: OcrConfig, retrieval: RetrievalConfig): IngestionBody {
  return { ocr, minArticleWords: retrieval.minArticleWords, skipImages: retrieval.skipImages };
}
