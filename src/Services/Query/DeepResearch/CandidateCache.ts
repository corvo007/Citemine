import type { NormalizedPaper } from "@/Types/Retrieval";
import type { SearchCandidate } from "@/Types/DeepResearch";
import { BoundedMap } from "@/Lib/BoundedMap";

/**
 * Per-query cache mapping candidateId → NormalizedPaper.
 * search_online / get_references / find_similar store results here;
 * ingest_papers retrieves full NormalizedPaper by candidateId.
 */
export class CandidateCache {
  private cache = new Map<string, NormalizedPaper>();
  private queryCache = new BoundedMap<string, SearchCandidate[]>(200);
  private counter = 0;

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
