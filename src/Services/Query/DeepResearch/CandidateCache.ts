import type { NormalizedPaper } from "@/Types/Retrieval";
import type { SearchCandidate } from "@/Types/DeepResearch";
import { BoundedMap } from "@/Lib/Concurrency/BoundedMap";
import { computeTitleFingerprint } from "@/Lib/Paper/WorkIdentity";

/** One identity per paper across sources: DOI first, then the title fingerprint, then the bare title. */
export function paperIdentity(paper: NormalizedPaper): string {
  if (paper.doi != null && paper.doi.length > 0) return `doi:${paper.doi.toLowerCase()}`;
  const fingerprint = computeTitleFingerprint(paper.title, paper.authors);
  return fingerprint != null ? `fp:${fingerprint}` : `title:${paper.title.toLowerCase()}`;
}

/**
 * Per-query cache mapping candidateId → NormalizedPaper.
 * search_online / get_references / find_similar store results here;
 * ingest_papers retrieves full NormalizedPaper by candidateId.
 * It also counts, per referenced paper, how many of this run's ingested papers cite it: a paper that
 * several ingested papers share in their reference lists is a foundation of the field the run is
 * reading, whatever its own citation count.
 */
export class CandidateCache {
  private cache = new Map<string, NormalizedPaper>();
  private queryCache = new BoundedMap<string, SearchCandidate[]>(200);
  private referenceSources = new Map<string, Set<string>>();
  private counter = 0;

  /** Record that `sourcePaperId`'s reference list contains these papers. */
  recordReferences(sourcePaperId: string, papers: NormalizedPaper[]): void {
    for (const paper of papers) {
      const key = paperIdentity(paper);
      const sources = this.referenceSources.get(key) ?? new Set<string>();
      sources.add(sourcePaperId);
      this.referenceSources.set(key, sources);
    }
  }

  /** How many distinct ingested papers have cited this paper in this run's get_references calls. */
  referenceSourceCount(paper: NormalizedPaper): number {
    return this.referenceSources.get(paperIdentity(paper))?.size ?? 0;
  }

  /** Store papers and return lightweight SearchCandidate views. */
  addCandidates(papers: NormalizedPaper[]): SearchCandidate[] {
    return papers.map((p) => {
      const candidateId = `cand-${++this.counter}`;
      this.cache.set(candidateId, p);
      return {
        candidateId,
        title: p.title,
        authors: p.authors,
        year: p.year,
        journal: p.journal,
        abstract: p.abstract,
        citationCount: p.citationCount,
        doi: p.doi,
        s2Id: p.s2Id,
        impactFactor: p.quality?.impactFactor ?? null,
        quartile: p.quality?.sciQuartile ?? null,
        isRetracted: p.isRetracted,
        paperType: p.paperType ?? null,
        isOpenAccess: p.isOpenAccess ?? false,
      };
    });
  }

  /** Retrieve a single NormalizedPaper by candidateId. */
  getCandidate(id: string): NormalizedPaper | undefined {
    return this.cache.get(id);
  }

  /** Retrieve full NormalizedPaper by candidateId. Returns only found entries. */
  getCandidates(ids: string[]): NormalizedPaper[] {
    const result: NormalizedPaper[] = [];
    for (const id of ids) {
      const paper = this.cache.get(id);
      if (paper != null) result.push(paper);
    }
    return result;
  }

  /** Check if a query has cached results (prevents redundant external API calls). */
  getCachedQuery(queryHash: string): SearchCandidate[] | undefined {
    return this.queryCache.get(queryHash);
  }

  /** Store search results for a query hash. */
  setCachedQuery(queryHash: string, results: SearchCandidate[]): void {
    this.queryCache.set(queryHash, results);
  }

  get size(): number {
    return this.cache.size;
  }
}
