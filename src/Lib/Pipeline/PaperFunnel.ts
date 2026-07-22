import { computeTitleFingerprint } from "@/Services/Ingestion/WorkIdentity";
import { getPublisherByDoi } from "@/Lib/DoiPrefix";
import type { NormalizedPaper } from "@/Types/Retrieval";

/**
 * Pipeline-scoped per-paper provenance funnel for Online search.
 *
 * Tracks every paper from search → dedup → filter → rank → acquisition → ingestion → evidence,
 * recording where it died and why. Consumed by `provenance:funnel` trace event and
 * `scripts/analyze-provenance.ts`.
 *
 * Lifetime = single Online query. Created alongside Tracer (gated by `isTracingEnabled()`).
 * `null` when tracing is off — all writers MUST use `?.recordXxx(...)` to no-op.
 */

export type DeathStage =
  | "metadata_filter"
  | "rank_below_topN"
  | "early_termination"
  | "db_dedup_skip"
  | "acquisition_failed"
  | "ingest_failed"
  | "no_chunks_retrieved"
  | "rerank_below_threshold"
  | "survived_to_evidence";

export type AcquisitionStatus = "success" | "failed" | "db_skipped" | "quota_skipped";

export interface PaperFunnelEntry {
  /** Stable funnel key: doi when present, else titleFingerprint(title, authors, year) */
  key: string;
  doi: string | null;
  title: string;
  /** Search providers that returned this paper (post-dedup union) */
  sources: string[];
  abstractFromProviders: string[];
  fulltextUrlFromProviders: string[];
  year: number | null;
  publisherDomain: string | null;
  paperType: string | null;
  hasQuartile: boolean;
  hasImpactFactor: boolean;
  citationCount: number | null;
  hadAbstractFromSearch: boolean;
  hadFulltextUrl: boolean;

  // ── Rank stage ──
  /** Raw reranker relevance score [0, 1] (post-normalization) */
  relevanceScore: number | null;
  /** Bibliometric quality score [0, 1] (paperQualityScore output) */
  qualityScore: number | null;
  /** true = no quartile + no impactFactor; quality is structural zero, not low-rated */
  qualityDataMissing: boolean;
  /** Combined RELEVANCE_WEIGHT × relevance + (1-w) × gatedQuality */
  finalScore: number | null;
  /** 1-based position in the FULL ranked list (may exceed topCandidates) */
  rankPosition: number | null;
  /** Derived: rankPosition <= topCandidates */
  inTopCandidates: boolean;

  // ── Acquisition / ingestion stage ──
  acquisitionStatus: AcquisitionStatus | null;
  acquisitionErrorCategory: string | null;
  acquisitionErrorDetail: string | null;
  ingestedChunkCount: number | null;

  // ── Retrieval / evidence stage ──
  recalledChunkCount: number | null;
  rerankerMaxScore: number | null;
  evidenceChunkCount: number | null;

  /** Final death stage; null until pipeline assigns. survived_to_evidence = winner. */
  death: DeathStage | null;
}

/** Compute the canonical funnel key for a paper. */
export function funnelKey(paper: NormalizedPaper): string {
  if (paper.doi != null && paper.doi.length > 0) return paper.doi;
  return computeTitleFingerprint(paper.title, paper.authors) ?? `notitle:${paper.title.slice(0, 80)}`;
}

function unionStrings(a: string[] | undefined, b: string[] | undefined): string[] {
  return [...new Set([...(a ?? []), ...(b ?? [])])];
}

export { unionStrings };

/**
 * Pipeline-scoped funnel. Single mutable state object passed via PipelineContext.
 * All `record*` methods are no-ops if entry not found (defensive — search-side may
 * not yet have created an entry when later stages report).
 */
export class PaperFunnel {
  private readonly entries = new Map<string, PaperFunnelEntry>();
  /** workId → funnel key — set at acquisition entry, used by ingest/evidence stages */
  private readonly workIdToKey = new Map<string, string>();

  size(): number {
    return this.entries.size;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  get(key: string): PaperFunnelEntry | undefined {
    return this.entries.get(key);
  }

  /** All entries snapshot (for `provenance:funnel` event dump). */
  list(): PaperFunnelEntry[] {
    return [...this.entries.values()];
  }

  /**
   * Insert or merge a paper at the search/dedup boundary.
   * Idempotent: re-calling with the same key UNIONS provenance arrays so the funnel
   * preserves contributions from every provider, even if a later dedup winner's
   * `sources` array missed one.
   */
  upsertFromPaper(paper: NormalizedPaper): PaperFunnelEntry {
    const key = funnelKey(paper);
    const existing = this.entries.get(key);
    if (existing != null) {
      existing.sources = unionStrings(existing.sources, paper.sources);
      existing.abstractFromProviders = unionStrings(existing.abstractFromProviders, paper.abstractFromProviders);
      existing.fulltextUrlFromProviders = unionStrings(
        existing.fulltextUrlFromProviders,
        paper.fulltextUrlFromProviders,
      );
      if ((paper.citationCount ?? 0) > (existing.citationCount ?? 0)) {
        existing.citationCount = paper.citationCount;
        existing.year = paper.year;
        existing.hadAbstractFromSearch = paper.abstract != null && paper.abstract.length > 0;
        existing.hadFulltextUrl = paper.pdfUrl != null || paper.landingPageUrl != null;
      }
      return existing;
    }
    const entry: PaperFunnelEntry = {
      key,
      doi: paper.doi,
      title: paper.title,
      sources: paper.sources ?? [],
      abstractFromProviders: paper.abstractFromProviders ?? [],
      fulltextUrlFromProviders: paper.fulltextUrlFromProviders ?? [],
      year: paper.year,
      publisherDomain: (paper.doi != null ? getPublisherByDoi(paper.doi) : null) ?? paper.publisherDomain ?? null,
      paperType: paper.paperType ?? null,
      hasQuartile: paper.quality?.sciQuartile != null,
      hasImpactFactor: paper.quality?.impactFactor != null,
      citationCount: paper.citationCount,
      hadAbstractFromSearch: paper.abstract != null && paper.abstract.length > 0,
      hadFulltextUrl: paper.pdfUrl != null || paper.landingPageUrl != null,
      relevanceScore: null,
      qualityScore: null,
      qualityDataMissing: false,
      finalScore: null,
      rankPosition: null,
      inTopCandidates: false,
      acquisitionStatus: null,
      acquisitionErrorCategory: null,
      acquisitionErrorDetail: null,
      ingestedChunkCount: null,
      recalledChunkCount: null,
      rerankerMaxScore: null,
      evidenceChunkCount: null,
      death: null,
    };
    this.entries.set(key, entry);
    return entry;
  }

  /** Bulk seed from an array of papers — used after enrich so quality fields are populated. */
  upsertBatch(papers: NormalizedPaper[]): void {
    for (const p of papers) this.upsertFromPaper(p);
  }

  /** Refresh quality fields after enrichment (paper.quality may now be set). */
  refreshQualityFlags(papers: NormalizedPaper[]): void {
    for (const p of papers) {
      const entry = this.entries.get(funnelKey(p));
      if (entry == null) continue;
      entry.hasQuartile = p.quality?.sciQuartile != null;
      entry.hasImpactFactor = p.quality?.impactFactor != null;
    }
  }

  /** Mark a paper as filtered out by metadata filter (year/quality). */
  markFilteredOut(paper: NormalizedPaper): void {
    const entry = this.entries.get(funnelKey(paper));
    if (entry == null || entry.death != null) return;
    entry.death = "metadata_filter";
  }

  recordRankScores(
    paper: NormalizedPaper,
    relevanceScore: number,
    qualityScore: number,
    finalScore: number,
    rankPosition: number,
    topCandidates: number,
  ): void {
    const entry = this.entries.get(funnelKey(paper));
    if (entry == null) return;
    entry.relevanceScore = relevanceScore;
    entry.qualityScore = qualityScore;
    entry.qualityDataMissing = !entry.hasQuartile && !entry.hasImpactFactor;
    entry.finalScore = finalScore;
    entry.rankPosition = rankPosition;
    entry.inTopCandidates = rankPosition <= topCandidates;
    if (!entry.inTopCandidates && entry.death == null) entry.death = "rank_below_topN";
  }

  /** Bind a workId (assigned at acquisition entry) to the funnel key for downstream lookup. */
  bindWorkId(workId: string, paper: NormalizedPaper): void {
    this.workIdToKey.set(workId, funnelKey(paper));
  }

  recordAcquisition(
    paper: NormalizedPaper,
    status: AcquisitionStatus,
    error?: { category: string; detail: string },
  ): void {
    const entry = this.entries.get(funnelKey(paper));
    if (entry == null) return;
    entry.acquisitionStatus = status;
    if (error != null) {
      entry.acquisitionErrorCategory = error.category;
      entry.acquisitionErrorDetail = error.detail;
    }
    if (status === "failed" && entry.death == null) entry.death = "acquisition_failed";
    else if (status === "db_skipped" && entry.death == null) entry.death = "db_dedup_skip";
    else if (status === "quota_skipped" && entry.death == null) entry.death = "early_termination";
  }

  /** Override acquisition status by workId (e.g., quota reached after acquisition succeeded). */
  overrideAcquisitionByWorkId(workId: string, status: AcquisitionStatus): void {
    const key = this.workIdToKey.get(workId);
    if (key == null) return;
    const entry = this.entries.get(key);
    if (entry == null) return;
    entry.acquisitionStatus = status;
    if (status === "quota_skipped" && entry.death == null) entry.death = "early_termination";
  }

  recordIngestion(workId: string, chunkCount: number): void {
    const key = this.workIdToKey.get(workId);
    if (key == null) return;
    const entry = this.entries.get(key);
    if (entry == null) return;
    entry.ingestedChunkCount = chunkCount;
    if (chunkCount === 0 && entry.death == null) entry.death = "ingest_failed";
  }

  recordIngestDuplicate(workId: string): void {
    const key = this.workIdToKey.get(workId);
    if (key == null) return;
    const entry = this.entries.get(key);
    if (entry == null) return;
    entry.ingestedChunkCount = 0;
    if (entry.death == null) entry.death = "db_dedup_skip";
  }

  recordIngestFailure(workId: string): void {
    const key = this.workIdToKey.get(workId);
    if (key == null) return;
    const entry = this.entries.get(key);
    if (entry == null) return;
    if (entry.death == null) entry.death = "ingest_failed";
  }

  recordRecalledChunks(workId: string, count: number): void {
    const key = this.workIdToKey.get(workId);
    if (key == null) return;
    const entry = this.entries.get(key);
    if (entry == null) return;
    entry.recalledChunkCount = (entry.recalledChunkCount ?? 0) + count;
  }

  markBelowThreshold(workId: string): void {
    const key = this.workIdToKey.get(workId);
    if (key == null) return;
    const entry = this.entries.get(key);
    if (entry == null) return;
    if (entry.death == null) entry.death = "rerank_below_threshold";
  }

  recordEvidence(workId: string, chunkCount: number, rerankerMaxScore: number | null): void {
    const key = this.workIdToKey.get(workId);
    if (key == null) return;
    const entry = this.entries.get(key);
    if (entry == null) return;
    entry.evidenceChunkCount = chunkCount;
    entry.rerankerMaxScore = rerankerMaxScore;
    if (chunkCount > 0 && entry.death == null) entry.death = "survived_to_evidence";
  }

  /** Final pass: any entry without death gets a default. Call before dump. */
  finalize(): void {
    for (const entry of this.entries.values()) {
      if (entry.death == null) {
        // Shouldn't normally happen — papers either die or survive.
        // Defensive default: if reached evidence stage with chunks, alive; else mark by furthest stage.
        if (entry.evidenceChunkCount != null && entry.evidenceChunkCount > 0) {
          entry.death = "survived_to_evidence";
        } else if (entry.ingestedChunkCount != null) {
          entry.death = "no_chunks_retrieved";
        } else if (entry.acquisitionStatus === "success") {
          entry.death = "ingest_failed";
        } else if (entry.inTopCandidates) {
          entry.death = "early_termination";
        }
      }
    }
  }
}
