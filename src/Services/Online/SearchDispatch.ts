import { batchLookupS2 } from "@/Providers/Search/SemanticScholar";
import { batchLookupJournalQuality } from "@/Services/Online/JournalQuality";
import { getSettings } from "@/Services/Settings";
import { getSearchProvider } from "@/Lib/ProviderRegistry";
import type { SearchProviderConfig, JournalQualityConfig } from "@/Types/Settings";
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
/** Handle for a streaming search — results arrive via onBatch callback */
export interface SearchStream {
  /** Promise that resolves when ALL providers are done (or timed out) */
  done: Promise<void>;
  /** Number of providers that have returned so far */
  readonly resolved: number;
  readonly total: number;
}

/**
 * Launch all search providers in parallel. Results stream to `onBatch` as each provider returns.
 * Caller decides when to proceed — doesn't need to await `done`.
 *
 * Dedup and enrichment are NOT done here — caller handles it.
 */
export function streamSearchProviders(
  providers: SearchProviderConfig[],
  plan: QueryPlan,
  fetchLimit: number,
  onBatch: (papers: NormalizedPaper[], providerName: string) => void,
  onError?: (providerName: string, error: unknown) => void,
): SearchStream {
  const active = providers.filter((p) => p.enabled);
  if (active.length === 0) throw new Error("[Search] No enabled search providers");

  let resolved = 0;
  const startTime = Date.now();

  const providerPromises = active.map(async (config) => {
    try {
      const papers = await searchProvider(config, plan, fetchLimit);
      onBatch(papers, config.provider);
      console.log(`[Search] ${config.provider}: ${papers.length} results (${Date.now() - startTime}ms)`);
    } catch (err) {
      onError?.(config.provider, err);
      console.warn(`[Search] ${config.provider} failed: ${err}`);
    } finally {
      resolved++;
    }
  });

  return {
    done: Promise.allSettled(providerPromises).then(() => {}),
    get resolved() {
      return resolved;
    },
    total: active.length,
  };
}

/**
 * Convenience: search all providers and wait for all results (non-streaming).
 * Used by batch enrichment and other places that need the full result set.
 */
export async function searchAcademicDatabases(
  providers: SearchProviderConfig[],
  plan: QueryPlan,
  maxResults: number,
  overFetchMultiplier: number,
  filters: QueryFilters | undefined,
  onDegradation?: (msg: string) => void,
  journalQualityConfig?: JournalQualityConfig,
): Promise<NormalizedPaper[]> {
  const fetchLimit = Math.ceil(maxResults * overFetchMultiplier);
  const allPapers: NormalizedPaper[] = [];

  const stream = streamSearchProviders(providers, plan, fetchLimit, (papers) => allPapers.push(...papers));
  await stream.done;

  if (allPapers.length === 0) throw new Error("[Search] All providers failed or returned 0 results");

  const unique = deduplicateByDoi(allPapers);

  // Batch-enrich papers missing abstract via S2 batch lookup (only if S2 provider is enabled)
  const active = providers.filter((p) => p.enabled);
  const s2Config = active.find((c) => c.provider === "semantic_scholar");
  const needEnrich = unique.filter((p) => p.abstract == null && p.doi != null);
  if (s2Config != null && needEnrich.length > 0) {
    const s2ApiKey = "apiKey" in s2Config ? s2Config.apiKey : undefined;
    const ids = needEnrich.map((p) => `DOI:${p.doi}`);
    try {
      const enriched = await batchLookupS2(ids, undefined, s2ApiKey);
      const enrichMap = new Map(enriched.map((p) => [p.externalIds?.DOI, p]));
      for (const paper of needEnrich) {
        if (paper.doi == null) continue;
        const s2 = enrichMap.get(paper.doi);
        if (s2 == null) continue;
        if (s2.abstract != null) paper.abstract = s2.abstract;
        paper.s2Id ??= s2.paperId;
        if (paper.pdfUrl == null && s2.openAccessPdf?.url != null) paper.pdfUrl = s2.openAccessPdf.url;
        if (paper.citationCount == null && s2.citationCount != null) paper.citationCount = s2.citationCount;
      }
      console.log(`[Search] S2 batch enriched ${enriched.length}/${needEnrich.length} papers`);
    } catch (err) {
      console.warn(`[Search] S2 batch enrichment failed: ${err}`);
    }
  }

  // Enrich with journal quality data
  const journalNames = unique.map((p) => p.journal).filter((j): j is string => j != null);
  if (journalNames.length > 0) {
    const qualityMap = await batchLookupJournalQuality(
      journalNames,
      journalQualityConfig ?? getSettings().journalQuality,
    );
    for (const paper of unique) {
      if (paper.journal != null) {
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
  const plain = plan.rewrites[0] ?? plan.originalQuestion;
  const timeout = config.timeoutMs;

  const result = await Promise.race([
    searchProviderInner(config, plan, plain, limit),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${config.provider} timed out after ${timeout}ms`)), timeout),
    ),
  ]);
  return result;
}

async function searchProviderInner(
  config: SearchProviderConfig,
  plan: QueryPlan,
  plain: string,
  limit: number,
): Promise<NormalizedPaper[]> {
  return getSearchProvider(config.provider)(config, plan, plain, limit);
}

// --- S2 normalizer (exported for use by recommendations) ---

import type { S2Paper } from "@/Providers/Search/SemanticScholar";

export function normalizeS2Paper(p: S2Paper): NormalizedPaper {
  const doi = p.externalIds?.DOI ?? null;
  const landingPageUrl = doi != null ? `https://doi.org/${doi}` : null;
  return {
    doi,
    title: p.title,
    authors: p.authors.map((a) => a.name),
    year: p.year,
    citationCount: p.citationCount,
    isRetracted: p.isRetracted,
    pdfUrl: p.openAccessPdf?.url ?? null,
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal: p.journal?.name ?? null,
    abstract: p.abstract,
    s2Id: p.paperId,
  };
}

// --- Dedup + filters ---

function deduplicateByDoi(papers: NormalizedPaper[]): NormalizedPaper[] {
  const seenDoi = new Map<string, NormalizedPaper>();
  const seenTitle = new Map<string, NormalizedPaper>();
  const noDoi: NormalizedPaper[] = [];

  for (const paper of papers) {
    if (paper.doi !== null) {
      const existing = seenDoi.get(paper.doi);
      if (existing === undefined || (paper.citationCount ?? 0) > (existing.citationCount ?? 0)) {
        seenDoi.set(paper.doi, paper);
      }
    } else {
      const normTitle = normalizeTitle(paper.title);
      if (normTitle.length === 0) {
        noDoi.push(paper);
        continue;
      }
      const existing = seenTitle.get(normTitle);
      if (existing === undefined || (paper.citationCount ?? 0) > (existing.citationCount ?? 0)) {
        seenTitle.set(normTitle, paper);
      }
    }
  }

  return [...seenDoi.values(), ...seenTitle.values(), ...noDoi];
}

/** Normalize title for dedup: lowercase, strip punctuation and whitespace */
function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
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

// --- Helpers ---

/** Extract hostname without www prefix from a URL */
function extractDomain(url: string | null): string | null {
  if (url == null) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
