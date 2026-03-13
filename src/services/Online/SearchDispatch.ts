import { searchSemanticScholar } from "@/Providers/Search/SemanticScholar";
import { searchCrossRef } from "@/Providers/Search/CrossRef";
import { searchOpenAlex, invertAbstract } from "@/Providers/Search/OpenAlex";
import { searchArxiv } from "@/Providers/Search/ArXiv";
import { searchPubMed } from "@/Providers/Search/PubMed";
import { searchBioRxiv } from "@/Providers/Search/BioRxiv";
import { batchLookupJournalQuality } from "@/Services/Online/JournalQuality";
import type { EuropePmcResult } from "@/Providers/Search/PubMed";
import type { ArxivEntry } from "@/Providers/Search/ArXiv";
import type { GoogleScholarResult } from "@/Providers/Search/GoogleScholar";
import { buildEuropePmcQuery, buildArxivQuery, buildGoogleScholarQuery } from "@/Services/Online/QueryBuilder";
import type { SearchProviderConfig } from "@/Types/Settings";
import type { QueryFilters, QueryPlan } from "@/Types/Query";
import type { NormalizedPaper } from "@/Types/Retrieval";

export type { NormalizedPaper };

/**
 * Fan-out search across all configured providers in parallel.
 * Platforms with structured query support (Europe PMC, arXiv, Google Scholar)
 * are searched twice: once with field-restricted syntax, once with plain keywords.
 *
 * Pipeline: search → dedup → quality enrichment → filter → truncate to maxResults.
 * Over-fetches by `overFetchMultiplier` to compensate for quality filtering losses.
 */
export async function searchAcademicDatabases(
  providers: SearchProviderConfig[],
  plan: QueryPlan,
  maxResults: number,
  overFetchMultiplier: number,
  filters: QueryFilters | undefined,
  onDegradation?: (msg: string) => void,
): Promise<NormalizedPaper[]> {
  const active = providers.filter((p) => p.enabled);

  if (active.length === 0) {
    throw new Error("[Search] No enabled search providers");
  }

  const fetchLimit = Math.ceil(maxResults * overFetchMultiplier);
  const results = await Promise.allSettled(active.map((config) => searchProvider(config, plan, fetchLimit)));

  const allPapers: NormalizedPaper[] = [];
  for (const [i, result] of results.entries()) {
    if (result.status === "fulfilled") {
      allPapers.push(...result.value);
    } else {
      console.warn(`[Search] ${active[i]?.provider} failed: ${result.reason}`);
    }
  }

  const unique = deduplicateByDoi(allPapers);

  // Enrich with journal quality data
  const journalNames = unique.map((p) => p.journal).filter((j): j is string => j !== null);
  if (journalNames.length > 0) {
    const qualityMap = await batchLookupJournalQuality(journalNames);
    for (const paper of unique) {
      if (paper.journal !== null) {
        paper.quality = qualityMap.get(paper.journal.toLowerCase().trim());
      }
    }
  }

  const filtered = filters !== undefined ? applyMetadataFiltersWithRelaxation(unique, filters, onDegradation) : unique;
  return filtered.slice(0, maxResults);
}

// --- Provider dispatch ---

async function searchProvider(
  config: SearchProviderConfig,
  plan: QueryPlan,
  limit: number,
): Promise<NormalizedPaper[]> {
  const plain = plan.originalQuestion;

  switch (config.provider) {
    case "semantic_scholar":
      return (await searchSemanticScholar(plain, limit, config.apiKey)).map((p) => ({
        doi: p.externalIds?.DOI ?? null,
        title: p.title,
        authors: p.authors.map((a) => a.name),
        year: p.year,
        citationCount: p.citationCount,
        isRetracted: p.isRetracted,
        pdfUrl: p.openAccessPdf?.url ?? null,
        journal: p.journal?.name ?? null,
        abstract: p.abstract,
      }));
    case "semantic_scholar_browser": {
      const { searchS2Browser } = await import("@/Providers/Search/SemanticScholarBrowser");
      return (await searchS2Browser(plain, limit, config.timeoutMs)).map((p) => ({
        doi: p.externalIds?.DOI ?? null,
        title: p.title,
        authors: p.authors.map((a) => a.name),
        year: p.year,
        citationCount: p.citationCount,
        isRetracted: p.isRetracted,
        pdfUrl: p.openAccessPdf?.url ?? null,
        journal: p.journal?.name ?? null,
        abstract: p.abstract,
      }));
    }
    case "crossref":
      return (await searchCrossRef(plain, limit)).map((p) => ({
        doi: p.DOI,
        title: p.title?.[0] ?? "Untitled",
        authors: (p.author ?? []).map((a) => `${a.given ?? ""} ${a.family ?? ""}`.trim()),
        year: p.published?.["date-parts"]?.[0]?.[0] ?? null,
        citationCount: p["is-referenced-by-count"],
        isRetracted: false,
        pdfUrl: p.link?.find((l) => l["content-type"] === "application/pdf")?.URL ?? null,
        journal: p["container-title"]?.[0] ?? null,
        abstract: p.abstract ?? null,
      }));
    case "openalex":
      return (await searchOpenAlex(plain, limit)).map((p) => ({
        doi: p.doi,
        title: p.title,
        authors: p.authorships.map((a) => a.author.display_name),
        year: p.publication_year,
        citationCount: p.cited_by_count,
        isRetracted: p.is_retracted,
        pdfUrl: p.open_access.oa_url,
        journal: p.primary_location?.source?.display_name ?? null,
        abstract: invertAbstract(p.abstract_inverted_index),
      }));

    // --- Dual-search platforms: structured + plain ---

    case "arxiv":
      return dualSearch(
        () => searchArxiv(buildArxivQuery(plan), limit),
        () => searchArxiv(plain, limit),
        normalizeArxiv,
      );
    case "pubmed":
      return dualSearch(
        () => searchPubMed(buildEuropePmcQuery(plan), limit),
        () => searchPubMed(plain, limit),
        normalizeEuropePmc,
      );
    case "biorxiv":
      return dualSearch(
        () => searchBioRxiv(buildEuropePmcQuery(plan), limit),
        () => searchBioRxiv(plain, limit),
        normalizeEuropePmc,
      );
    case "google_scholar": {
      const { searchGoogleScholar } = await import("@/Providers/Search/GoogleScholar");
      return dualSearch(
        () => searchGoogleScholar(buildGoogleScholarQuery(plan), limit, config.timeoutMs),
        () => searchGoogleScholar(plain, limit, config.timeoutMs),
        normalizeGoogleScholar,
      );
    }
  }
}

// --- Dual search helper ---

async function dualSearch<T>(
  structured: () => Promise<T[]>,
  plain: () => Promise<T[]>,
  normalize: (item: T) => NormalizedPaper,
): Promise<NormalizedPaper[]> {
  const [r1, r2] = await Promise.allSettled([structured(), plain()]);
  const papers: NormalizedPaper[] = [];
  if (r1.status === "fulfilled") papers.push(...r1.value.map(normalize));
  else console.warn(`[Search] Structured query failed: ${r1.reason}`);
  if (r2.status === "fulfilled") papers.push(...r2.value.map(normalize));
  else console.warn(`[Search] Plain query failed: ${r2.reason}`);
  return papers;
}

// --- Normalizers ---

function normalizeArxiv(p: ArxivEntry): NormalizedPaper {
  return {
    doi: p.doi,
    title: p.title,
    authors: p.authors,
    year: p.published ? parseInt(p.published.substring(0, 4), 10) : null,
    citationCount: null,
    isRetracted: false,
    pdfUrl: p.pdfUrl,
    journal: p.journalRef,
    abstract: p.summary,
  };
}

function normalizeEuropePmc(p: EuropePmcResult): NormalizedPaper {
  const pdfEntry = p.fullTextUrlList?.fullTextUrl.find((u) => u.documentStyle === "pdf");
  return {
    doi: p.doi,
    title: p.title,
    authors: p.authorString.split(/,\s*/).filter(Boolean),
    year: p.pubYear ? parseInt(p.pubYear, 10) : null,
    citationCount: p.citedByCount,
    isRetracted: false,
    pdfUrl: pdfEntry?.url ?? null,
    journal: p.journalTitle,
    abstract: p.abstractText,
  };
}

function normalizeGoogleScholar(p: GoogleScholarResult): NormalizedPaper {
  return {
    doi: null,
    title: p.title,
    authors: p.authors.split(/,\s*/).filter(Boolean),
    year: p.year,
    citationCount: p.citationCount,
    isRetracted: false,
    pdfUrl: p.pdfUrl,
    journal: p.journal,
    abstract: p.snippet,
  };
}

// --- Dedup + filters ---

function deduplicateByDoi(papers: NormalizedPaper[]): NormalizedPaper[] {
  const seen = new Map<string, NormalizedPaper>();
  const noDoi: NormalizedPaper[] = [];

  for (const paper of papers) {
    if (paper.doi !== null) {
      const existing = seen.get(paper.doi);
      if (existing === undefined || (paper.citationCount ?? 0) > (existing.citationCount ?? 0)) {
        seen.set(paper.doi, paper);
      }
    } else {
      noDoi.push(paper);
    }
  }

  return [...seen.values(), ...noDoi];
}

/**
 * Apply metadata + quality filters.
 *
 * For quality filters (IF, quartile, warned), precise easyScholar data is preferred.
 * When precise data is unavailable (e.g. CS conferences without IF), the filter
 * degrades to the coarse quality tier:
 *   minImpactFactor >= 10  → tier <= 1 (top)
 *   maxSciQuartile = Q1    → tier <= 2 (high)
 *   maxSciQuartile = Q2    → tier <= 3 (medium)
 *   maxSciQuartile = Q3/Q4 → tier <= 4 (pass all)
 */
function applyMetadataFilters(papers: NormalizedPaper[], filters: QueryFilters): NormalizedPaper[] {
  return papers.filter((p) => {
    if (filters.minYear !== undefined && (p.year === null || p.year < filters.minYear)) return false;
    if (filters.maxYear !== undefined && (p.year === null || p.year > filters.maxYear)) return false;
    if (
      filters.minCitationCount !== undefined &&
      (p.citationCount === null || p.citationCount < filters.minCitationCount)
    )
      return false;
    if (filters.excludeRetracted === true && p.isRetracted) return false;

    // Coarse tier filter (always works, regardless of data source)
    if (filters.minSourceQuality !== undefined && p.quality !== undefined) {
      if (p.quality.tier > filters.minSourceQuality) return false;
    }

    // Precise quality filters — degrade to tier when precise data is missing
    if (filters.minImpactFactor !== undefined) {
      if (p.quality === undefined) return false;
      if (p.quality.impactFactor !== null) {
        if (p.quality.impactFactor < filters.minImpactFactor) return false;
      } else {
        // Degrade: IF >= 10 → tier 1, IF >= 5 → tier 2, IF >= 2 → tier 3
        const tierFallback = filters.minImpactFactor >= 10 ? 1 : filters.minImpactFactor >= 5 ? 2 : 3;
        if (p.quality.tier > tierFallback) return false;
      }
    }

    if (filters.maxSciQuartile !== undefined) {
      if (p.quality === undefined) return false;
      const maxRank = "Q1Q2Q3Q4".indexOf(filters.maxSciQuartile) / 2 + 1;
      if (p.quality.sciQuartile !== null) {
        const rank = "Q1Q2Q3Q4".indexOf(p.quality.sciQuartile) / 2 + 1;
        if (rank > maxRank) return false;
      } else {
        const tierFallback = maxRank === 1 ? 2 : maxRank === 2 ? 3 : 4;
        if (p.quality.tier > tierFallback) return false;
      }
    }

    if (filters.excludeWarned === true && p.quality?.isWarned === true) return false;

    return true;
  });
}

/** Apply filters with relaxation: if quality filters yield 0 results, strip them and notify. */
function applyMetadataFiltersWithRelaxation(
  papers: NormalizedPaper[],
  filters: QueryFilters,
  onDegradation?: (msg: string) => void,
): NormalizedPaper[] {
  const result = applyMetadataFilters(papers, filters);
  if (result.length > 0) return result;

  const hasQualityFilter =
    filters.minSourceQuality !== undefined ||
    filters.minImpactFactor !== undefined ||
    filters.maxSciQuartile !== undefined ||
    filters.excludeWarned === true;

  if (!hasQualityFilter) return result;

  // Strip all quality-related filters, keep structural filters (year, citation, retracted)
  const relaxed = applyMetadataFilters(papers, {
    minYear: filters.minYear,
    maxYear: filters.maxYear,
    minCitationCount: filters.minCitationCount,
    excludeRetracted: filters.excludeRetracted,
  });

  if (relaxed.length > 0) {
    onDegradation?.(
      `Online quality filters yielded 0 papers, relaxed to all tiers (${relaxed.length} papers available)`,
    );
    return relaxed;
  }

  return [];
}
