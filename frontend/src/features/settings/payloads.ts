import type { JournalQualityConfig, OnlineSearchConfig, RetrievalBody, RetrievalConfig, SearchBody } from "@/types/api";

export function buildSearchBody(onlineSearch: OnlineSearchConfig): SearchBody {
  return {
    searchProviders: onlineSearch.searchProviders,
    pdfSourceProviders: onlineSearch.pdfSourceProviders,
    downloadProviders: onlineSearch.downloadProviders,
    fullTextProviders: onlineSearch.fullTextProviders,
    fullText: onlineSearch.fullText,
    maxResults: onlineSearch.maxResults,
    overFetchMultiplier: onlineSearch.overFetchMultiplier,
    targetIngested: onlineSearch.targetIngested,
    initialConcurrency: onlineSearch.initialConcurrency,
    maxConcurrency: onlineSearch.maxConcurrency,
    stallThresholdMs: onlineSearch.stallThresholdMs,
    topCandidates: onlineSearch.topCandidates,
    acquisitionMode: onlineSearch.acquisitionMode,
  };
}

export function buildRetrievalBody(
  retrieval: RetrievalConfig,
  journalQuality: JournalQualityConfig,
  contactEmail: string,
): RetrievalBody {
  return {
    retrieval,
    journalQuality,
    contactEmail,
  };
}
