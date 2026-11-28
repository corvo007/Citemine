import { batchLookupS2 } from "@/Providers/Clients/SemanticScholar";
import { normalizeS2Paper } from "@/Providers/Clients/SemanticScholar";
import { batchLookupJournalQuality } from "@/Services/Online/JournalQuality";
import { getSettings, searchProviderConfig } from "@/Services/Settings";
import { getSearchProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import type { SearchPlanOptions } from "@/Providers/Search/Types";
import { BadRequestError, isApiError, ServiceUnavailableError, TimeoutError } from "@/Lib/Errors/ApiError";
import { unionStrings } from "@/Lib/Pipeline/PaperFunnel";
import type { SearchProviderConfig } from "@/Types/ProviderSettings";
import type { QueryFilters, QueryPlan } from "@/Types/Query";
import type { ProgressLine } from "@/Types/Progress";
import { normalizedPaperSchema, type NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";
import { recordProviderAttempt } from "@/Lib/Telemetry/Telemetry";
import { journalQualityKey } from "@/Lib/Paper/MetadataText";
import { prefersVersion, sameFirstAuthor, workTitleKey } from "@/Lib/Paper/WorkIdentity";

export { normalizeS2Paper };
export type { NormalizedPaper };

/**
 * Fan-out search across all configured providers in parallel.
 * Platforms with structured query support (Europe PMC, arXiv) also get one
 * field-restricted query built from the plan, besides each rewrite as plain keywords.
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
  /** Providers that have not returned yet */
  readonly pending: string[];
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
  onBatch: (
    papers: NormalizedPaper[],
    providerName: string,
    wallStartMs: number,
    durationMs: number,
    error?: Error,
  ) => void,
  onError?: (providerName: string, error: unknown, wallStartMs: number, durationMs: number) => void,
  signal?: AbortSignal,
  planOptions: SearchPlanOptions = {},
): SearchStream {
  const active = providers.filter((p) => p.enabled);
  if (active.length === 0) throw new ServiceUnavailableError("No enabled search providers", "search");

  let resolved = 0;
  const pending = new Set(active.map((config) => config.provider));
  const startTime = Date.now();

  const providerPromises = active.map(async (config) => {
    const reqStart = Date.now();
    try {
      const { papers, error } = await searchProvider(config, plan, fetchLimit, signal, planOptions);
      annotateProvenance(papers, config.provider);
      recordProviderAttempt("search", config.provider, { ok: error == null, durationMs: Date.now() - reqStart, error });
      onBatch(papers, config.provider, reqStart, Date.now() - reqStart, error);
      log.debug({ module: "Search" }, `${config.provider}: ${papers.length} results (${Date.now() - startTime}ms)`);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      recordProviderAttempt("search", config.provider, { ok: false, durationMs: Date.now() - reqStart, error: err });
      onError?.(config.provider, err, reqStart, Date.now() - reqStart);
      log.warn({ module: "Search" }, `${config.provider} failed: ${err}`);
    } finally {
      resolved++;
      pending.delete(config.provider);
    }
  });

  return {
    done: Promise.allSettled(providerPromises).then(() => signal?.throwIfAborted()),
    get resolved() {
      return resolved;
    },
    total: active.length,
    get pending() {
      return [...pending];
    },
  };
}

/**
 * Enrich a list of papers in-place:
 * 1. S2 batch lookup — fills missing abstract / s2Id / pdfUrl / citationCount
 * 2. Journal quality — fills quality.impactFactor / sciQuartile via easyScholar / OpenAlex
 *
 * Mutates the input array. Call after dedup, before ingestion.
 */
export async function enrichPapers(
  papers: NormalizedPaper[],
  providers: SearchProviderConfig[],
  signal?: AbortSignal,
): Promise<void> {
  // S2 batch enrichment: abstract, journal, s2Id, open-access PDF, citation count
  const active = providers.filter((p) => p.enabled);
  const s2Config = searchProviderConfig("semantic_scholar", active);
  const needEnrich = papers.filter((p) => (p.abstract == null || p.journal == null) && p.doi != null);
  if (s2Config != null && needEnrich.length > 0) {
    const s2ApiKey = s2Config.apiKey;
    try {
      const matched = await fillFromS2Batch(needEnrich, s2ApiKey, signal);
      log.info({ module: "Search" }, `S2 batch enriched ${matched}/${needEnrich.length} papers`);
    } catch (err) {
      if (signal?.aborted === true) throw err;
      log.warn({ module: "Search" }, `S2 batch enrichment failed: ${err}`);
    }
  }

  // Journal quality enrichment (easyScholar / OpenAlex)
  const journalNames = papers.map((p) => p.journal).filter((j): j is string => j != null);
  if (journalNames.length > 0) {
    const qualityMap = await batchLookupJournalQuality(journalNames, getSettings().journalQuality, signal);
    for (const paper of papers) {
      if (paper.journal != null) paper.quality = qualityMap.get(journalQualityKey(paper.journal));
    }
  }
}

/**
 * Sources an agent names (MCP or Deep Research search_online) must be enabled in the settings: with a
 * disabled one, nothing was left to search and the call failed as a retryable 503 "No enabled search
 * providers". Throws a 400 that names the enabled sources. Quick search's domain whitelist is not
 * checked: it names every source its domain suits, and searchOnly keeps the enabled ones.
 */
export function checkRequestedSources(sources: string[] | undefined): void {
  if (sources == null || sources.length === 0) return;
  const enabled = getSettings()
    .onlineSearch.searchProviders.filter((p) => p.enabled)
    .map((p) => p.provider);
  const unusable = sources.filter((source) => !enabled.some((provider) => provider === source));
  if (unusable.length === 0) return;
  throw new BadRequestError(
    `${unusable.join(", ")} ${unusable.length === 1 ? "is" : "are"} not enabled in CiteMine's settings. Enabled sources: ${enabled.join(", ")}. Name some of these, or leave sources out to search them all.`,
    { unusable, enabled },
  );
}

// --- Provider dispatch ---

async function searchProvider(
  config: SearchProviderConfig,
  plan: QueryPlan,
  limit: number,
  parentSignal: AbortSignal | undefined,
  planOptions: SearchPlanOptions,
): Promise<{ papers: NormalizedPaper[]; error?: Error }> {
  const queries = plan.rewrites.length > 0 ? plan.rewrites : [plan.originalQuestion];
  const provider = getSearchProvider(config.provider);
  const perQueryLimit = Math.ceil(limit / queries.length);
  const run = (plain: string) =>
    searchOneQuery(
      config,
      plain,
      (signal) => provider.search(config, plan, plain, perQueryLimit, signal),
      parentSignal,
    );

  // A query the provider builds from the plan alone is the same for every rewrite: it is sent once,
  // beside them, and its results come first, as when it went out with the first rewrite.
  const { searchPlan } = provider;
  const planned =
    searchPlan != null
      ? searchOneQuery(
          config,
          "query from the plan",
          (signal) => searchPlan(config, plan, perQueryLimit, planOptions, signal),
          parentSignal,
        )
      : null;

  // Each rewrite has the provider's full timeout, so one after another they can outlast the search
  // deadline; providers whose rate limit allows it take them side by side. Results keep rewrite order.
  const rewrites = async (): Promise<QueryOutcome[]> => {
    if (provider.parallelRewrites) return Promise.all(queries.map(run));
    const outcomes: QueryOutcome[] = [];
    for (const plain of queries) {
      const outcome = await run(plain);
      outcomes.push(outcome);
      if ("error" in outcome && !outcome.retryable) break;
    }
    return outcomes;
  };
  const [planOutcome, rewriteOutcomes] = await Promise.all([planned, rewrites()]);
  const outcomes = planOutcome != null ? [planOutcome, ...rewriteOutcomes] : rewriteOutcomes;
  const papers = outcomes.flatMap((outcome) => ("papers" in outcome ? outcome.papers : []));
  const queryError = outcomes.flatMap((outcome) => ("error" in outcome ? [outcome.error] : [])).at(-1);
  if (outcomes.every((outcome) => "error" in outcome) && queryError != null) throw queryError;
  return { papers, error: queryError };
}

type QueryOutcome = { papers: NormalizedPaper[] } | { error: Error; retryable: boolean };

const PROBE_QUERY = "protein";

/**
 * One single-result search through the provider's own code and timeout, for the settings health
 * check: it resolves when the source answered (even with no hits) and throws why it did not.
 */
export async function probeSearchProvider(config: SearchProviderConfig, signal?: AbortSignal): Promise<void> {
  const plan: QueryPlan = {
    originalQuestion: PROBE_QUERY,
    cleanedQuestion: PROBE_QUERY,
    rewrites: [PROBE_QUERY],
    keyphrases: [PROBE_QUERY],
    keywords: [PROBE_QUERY],
    queryIntent: "factual",
  };
  const provider = getSearchProvider(config.provider);
  const outcome = await searchOneQuery(
    config,
    "health check",
    (probeSignal) => provider.search(config, plan, PROBE_QUERY, 1, probeSignal),
    signal,
  );
  if ("error" in outcome) throw outcome.error;
}

/** One query against one provider, within the provider's timeout. A stop is thrown, a failure returned. */
async function searchOneQuery(
  config: SearchProviderConfig,
  label: string,
  search: (signal: AbortSignal) => Promise<NormalizedPaper[]>,
  parentSignal?: AbortSignal,
): Promise<QueryOutcome> {
  parentSignal?.throwIfAborted();
  const timeout = config.timeoutMs;
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const signal = parentSignal != null ? AbortSignal.any([ac.signal, parentSignal]) : ac.signal;
  try {
    const papers = await Promise.race([
      search(signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new TimeoutError(`${config.provider} timed out after ${timeout}ms`, config.provider));
          ac.abort();
        }, timeout);
      }),
    ]);
    parentSignal?.throwIfAborted();
    return { papers };
  } catch (err) {
    parentSignal?.throwIfAborted();
    if (err instanceof Error && err.name === "AbortError") throw err;
    log.warn({ module: "Search" }, `${config.provider} query "${label.slice(0, 60)}" failed: ${err}`);
    return {
      error: err instanceof Error ? err : new Error(String(err)),
      retryable: !(isApiError(err) && !err.retryable),
    };
  } finally {
    clearTimeout(timer);
  }
}

// --- Provenance helpers ---

/** Stamp sources/abstractFromProviders/fulltextUrlFromProviders on freshly-returned provider papers. */
export function annotateProvenance(papers: NormalizedPaper[], providerName: string): void {
  for (const p of papers) {
    p.sources = [providerName];
    p.abstractFromProviders = p.abstract != null && p.abstract.length > 0 ? [providerName] : [];
    p.fulltextUrlFromProviders = p.pdfUrl != null || p.landingPageUrl != null ? [providerName] : [];
  }
}

/**
 * Whose abstract a merged paper keeps, most trusted first. PubMed (searched through Europe PMC) has the
 * MEDLINE abstract, which NLM curates and corrects after errata; arXiv and bioRxiv the authors' own text
 * of the preprint; Semantic Scholar plain text gathered from those and from publishers; Crossref the
 * publisher's deposit as first filed (not updated for corrections, often JATS-marked); CORE repository
 * harvests; OpenAlex a text rebuilt from a word-position index of the others. On 11-01 a WJD
 * meta-analysis read "P < 0.05" in Crossref and OpenAlex and "P > 0.05" in PubMed and the article.
 */
const ABSTRACT_SOURCE_ORDER: readonly string[] = [
  "pubmed",
  "arxiv",
  "biorxiv",
  "semantic_scholar",
  "semantic_scholar_internal",
  "s2_recommendations",
  "crossref",
  "core",
  "openalex",
] satisfies readonly (SearchProviderConfig["provider"] | "s2_recommendations")[];

/** The rank of the most trusted source a record's abstract came from; Infinity without an abstract. */
function abstractRank(paper: NormalizedPaper): number {
  return Math.min(
    ...(paper.abstractFromProviders ?? []).map((source) => {
      const rank = ABSTRACT_SOURCE_ORDER.indexOf(source);
      return rank < 0 ? ABSTRACT_SOURCE_ORDER.length : rank;
    }),
  );
}

/** Copy one field the kept record lacks (null, undefined or empty list) from its duplicate. */
function fillMissing<K extends keyof NormalizedPaper>(target: NormalizedPaper, source: NormalizedPaper, key: K): void {
  const value = target[key];
  if (value == null || (Array.isArray(value) && value.length === 0)) target[key] = source[key];
}

/**
 * Merge a duplicate of the same paper from another provider into the kept record. The abstract is the
 * one from the more trusted source (ABSTRACT_SOURCE_ORDER), whichever record is kept; every other field
 * the kept record lacks is filled (identifiers such as arxivId/s2Id drive later full-text sources), a
 * second PDF link becomes an alternate download, and retraction or open access from any source wins.
 */
function mergeProvenance(target: NormalizedPaper, source: NormalizedPaper): void {
  if (abstractRank(source) < abstractRank(target)) target.abstract = source.abstract;
  target.sources = unionStrings(target.sources, source.sources);
  target.abstractFromProviders = unionStrings(target.abstractFromProviders, source.abstractFromProviders);
  target.fulltextUrlFromProviders = unionStrings(target.fulltextUrlFromProviders, source.fulltextUrlFromProviders);
  const alternates = unionStrings(target.pdfUrlAlternates, [
    ...(source.pdfUrl != null ? [source.pdfUrl] : []),
    ...(source.pdfUrlAlternates ?? []),
  ]).filter((url) => url !== (target.pdfUrl ?? source.pdfUrl));
  for (const key of normalizedPaperSchema.keyof().options) fillMissing(target, source, key);
  target.pdfUrlAlternates = alternates.length > 0 ? alternates : target.pdfUrlAlternates;
  target.isRetracted = target.isRetracted || source.isRetracted;
  if (source.isOpenAccess === true) target.isOpenAccess = true;
}

/**
 * Fill what a candidate lacks from another record of the same work that a lookup fetched (by DOI,
 * arXiv id or title): every missing field, retraction and open access. Its sources stay: they count
 * the searches that returned it, which the enrichment order reads as consensus.
 */
export function fillFromLookup(target: NormalizedPaper, record: NormalizedPaper): void {
  for (const key of normalizedPaperSchema.keyof().options) if (key !== "sources") fillMissing(target, record, key);
  target.isRetracted = target.isRetracted || record.isRetracted;
  if (record.isOpenAccess === true) target.isOpenAccess = true;
}

/**
 * Look papers up in one S2 API batch, by arXiv id where they have one (S2 keeps it apart from a
 * published DOI), else by DOI, and fill what each lacks. The citation-count fill and enrichment ran
 * two copies of this request (11-10 review). Returns how many papers S2 had.
 */
export async function fillFromS2Batch(
  papers: NormalizedPaper[],
  apiKey: string | undefined,
  signal?: AbortSignal,
): Promise<number> {
  const bareDoi = (doi: string) => doi.replace(/^https?:\/\/doi\.org\//i, "").toLowerCase();
  const asked = papers.filter((p) => p.arxivId != null || p.doi != null);
  if (asked.length === 0) return 0;
  const found = await batchLookupS2(
    asked.map((p) => (p.arxivId != null ? `ARXIV:${p.arxivId}` : `DOI:${bareDoi(p.doi ?? "")}`)),
    undefined, // the default fields: the reply schema needs the title
    apiKey,
    signal,
  );
  const byDoi = new Map(found.flatMap((s) => (s.externalIds?.DOI != null ? [[bareDoi(s.externalIds.DOI), s]] : [])));
  const byArxiv = new Map(found.flatMap((s) => (s.externalIds?.ArXiv != null ? [[s.externalIds.ArXiv, s]] : [])));
  let matched = 0;
  for (const paper of asked) {
    const s2 =
      (paper.arxivId != null ? byArxiv.get(paper.arxivId) : undefined) ??
      (paper.doi != null ? byDoi.get(bareDoi(paper.doi)) : undefined);
    if (s2 == null) continue;
    fillFromLookup(paper, normalizeS2Paper(s2));
    matched += 1;
  }
  return matched;
}

// --- Dedup + filters ---

/**
 * Streaming dedup: drops duplicates against already-seen DOI/title maps and merges their
 * provenance into the previously-stored paper object (mutates the kept paper in place).
 * Used by both OnlineSearch and Online/CandidateSearch for incremental dedup.
 *
 * One work is the same DOI, or the same title with a first author both records can share: a
 * preprint and its journal version, or two versions of a preprint, carry different DOIs, and a
 * title match alone was never tried for records with a DOI, so both took acquisition slots (11-10:
 * Preprints.org and Frontiers records of one CRISPR review). The published version stands for the
 * work, with the higher citation count of the two.
 */
export function dedup(
  papers: NormalizedPaper[],
  seenDoi: Map<string, NormalizedPaper>,
  seenTitle: Map<string, NormalizedPaper[]>,
): NormalizedPaper[] {
  const novel: NormalizedPaper[] = [];
  for (const p of papers) {
    const doiKey = p.doi?.toLowerCase();
    const titleKey = workTitleKey(p.title);
    const sameDoi = doiKey != null ? seenDoi.get(doiKey) : undefined;
    const sameTitle =
      sameDoi == null && titleKey != null
        ? seenTitle.get(titleKey)?.find((kept) => sameFirstAuthor(kept.authors, p.authors))
        : undefined;
    if (sameDoi != null) {
      mergeProvenance(sameDoi, p);
      continue;
    }
    if (sameTitle != null) {
      const citations = Math.max(sameTitle.citationCount ?? 0, p.citationCount ?? 0);
      if (prefersVersion(p, sameTitle)) {
        // The kept object is already in the pool: it takes the preferred version's fields in place, and
        // the higher citation count of the two (the older version's, for an update or a preprint).
        const preferred = { ...p };
        mergeProvenance(preferred, sameTitle);
        Object.assign(sameTitle, preferred);
      } else mergeProvenance(sameTitle, p);
      if (sameTitle.citationCount != null || p.citationCount != null) sameTitle.citationCount = citations;
      if (doiKey != null) seenDoi.set(doiKey, sameTitle);
      continue;
    }
    if (doiKey != null) seenDoi.set(doiKey, p);
    if (titleKey != null) seenTitle.set(titleKey, [...(seenTitle.get(titleKey) ?? []), p]);
    novel.push(p);
  }
  return novel;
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
  const includeTypes =
    filters.includePaperTypes != null && filters.includePaperTypes.length > 0
      ? new Set<string>(filters.includePaperTypes)
      : null;
  const excludeTypes =
    filters.excludePaperTypes != null && filters.excludePaperTypes.length > 0
      ? new Set<string>(filters.excludePaperTypes)
      : null;
  const languageSet =
    filters.languages != null && filters.languages.length > 0 ? new Set<string>(filters.languages) : null;

  return papers.filter((p) => {
    if (filters.minYear !== undefined && (p.year === null || p.year < filters.minYear)) return false;
    if (filters.maxYear !== undefined && (p.year === null || p.year > filters.maxYear)) return false;
    // null = unknown (enrichment failed / provider didn't return), not "zero citations".
    // Let through — downstream ranking naturally deprioritizes papers without citation data.
    if (
      filters.minCitationCount !== undefined &&
      p.citationCount !== null &&
      p.citationCount < filters.minCitationCount
    )
      return false;
    if (filters.excludeRetracted === true && p.isRetracted) return false;

    // Coarse tier filter (always works, regardless of data source)
    if (filters.minSourceQuality !== undefined && p.quality !== undefined) {
      if (p.quality.tier > filters.minSourceQuality) return false;
    }

    // Precise quality filters — degrade to tier when precise data is missing.
    // When quality filter is active, enrichment runs on ALL papers (no cap), so
    // quality===undefined means the provider genuinely has no data → exclude.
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

    if (includeTypes != null) {
      if (p.paperType == null || !includeTypes.has(p.paperType)) return false;
    }
    if (excludeTypes != null) {
      if (p.paperType != null && excludeTypes.has(p.paperType)) return false;
    }
    if (languageSet != null) {
      if (p.language == null || !languageSet.has(p.language)) return false;
    }

    return true;
  });
}

/** Apply filters with relaxation: if quality filters yield 0 results, strip them and notify. */
export function applyMetadataFiltersWithRelaxation(
  papers: NormalizedPaper[],
  filters: QueryFilters,
  onDegradation?: (notice: ProgressLine) => void,
): NormalizedPaper[] {
  const result = applyMetadataFilters(papers, filters);
  if (result.length > 0) return result;

  const hasRelaxableFilter =
    filters.minSourceQuality !== undefined ||
    filters.minImpactFactor !== undefined ||
    filters.maxSciQuartile !== undefined ||
    filters.excludeWarned === true ||
    filters.minCitationCount !== undefined;

  if (!hasRelaxableFilter) return result;

  // Step 1: Strip quality filters, keep citation + structural
  const relaxedQuality = applyMetadataFilters(papers, {
    minYear: filters.minYear,
    maxYear: filters.maxYear,
    minCitationCount: filters.minCitationCount,
    excludeRetracted: filters.excludeRetracted,
    includePaperTypes: filters.includePaperTypes,
    excludePaperTypes: filters.excludePaperTypes,
    languages: filters.languages,
  });

  if (relaxedQuality.length > 0) {
    onDegradation?.({
      code: "online_quality_relaxed",
      message: `Online quality filters yielded 0 papers, relaxed to all tiers (${relaxedQuality.length} papers available)`,
      metrics: { count: relaxedQuality.length },
    });
    return relaxedQuality;
  }

  // Step 2: Also strip minCitationCount (ArXiv papers have citationCount=null)
  if (filters.minCitationCount !== undefined) {
    const relaxedCitation = applyMetadataFilters(papers, {
      minYear: filters.minYear,
      maxYear: filters.maxYear,
      excludeRetracted: filters.excludeRetracted,
      includePaperTypes: filters.includePaperTypes,
      excludePaperTypes: filters.excludePaperTypes,
      languages: filters.languages,
    });

    if (relaxedCitation.length > 0) {
      onDegradation?.({
        code: "online_citation_relaxed",
        message: `Quality + citation filters yielded 0 papers, relaxed both (${relaxedCitation.length} papers available)`,
        metrics: { count: relaxedCitation.length },
      });
      return relaxedCitation;
    }
  }

  onDegradation?.({
    code: "online_filters_empty",
    message: `${papers.length} papers found before filtering, 0 after all filters (even after relaxation)`,
    metrics: { count: papers.length },
  });
  return [];
}
