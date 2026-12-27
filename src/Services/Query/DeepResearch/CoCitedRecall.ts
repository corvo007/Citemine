/**
 * Before the writer starts: bring into the run's library the works its papers cite most often and the
 * researchers never reached. The researchers search the question's own vocabulary, so a field's
 * landmark trials and its comparator studies surface only when a search happens to rank them; a
 * 12-08 replay of four reports found 28 to 121 works cited by at least 5% of the papers each run had
 * read that no run had touched, among them STEP 3, STEP 8 and PIONEER 6 for a semaglutide report
 * (docs/reports/2026-12-08-dr-recency-check.md). The outline then lists them in its catalog and the
 * chapters' paper inventories find them by their text, with no extra agent judging which to read.
 *
 * This is the quick search's co-citation path (`findCoCitationPath`): a work joins under the exact
 * same thresholds (at least 20 citing papers, floor of 8, 5% share, and 0.6 of the top co-cited
 * work's count), a retracted one never does, and it is acquired without a relevance test, since a
 * landmark often shares none of the question's words (user, 12-08). Only one thing differs from quick
 * search: `missingOnly: true` with `limit: 10, pool: 100`, so already-acquired library papers do not
 * consume recall slots (keeping the 0.6 relative floor avoids pulling off-topic tail works when a
 * library already covers its core landmarks; docs/plans/2026-12-08-retrieval-path-convergence.md).
 */
import { findCoCitationPath } from "@/Services/Online/CoCitation";
import { enrichPapers } from "@/Services/Online/SearchDispatch";
import { listLibraryPapersPage, getWorkS2Id } from "@/Services/Library/PaperRepository";
import { ingestPapers } from "@/Services/Ingestion/IngestPapers";
import { invalidateSearchLibraryCache, throwIfEmbeddingDown } from "@/Services/Query/DeepResearch/PaperTools";
import type { DrEventEmitter } from "@/Services/Query/DeepResearch/DrEventRepository";
import { getSettings } from "@/Services/Settings";
import { checkHealth } from "@/Lib/Errors/ServiceHealth";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import type { RetrieveResult } from "@/Types/Library";
import { log } from "@/Lib/Logger";

/** How many works the library lacks are brought in. */
const RECALL_LIMIT = 10;
/** How many of the most co-cited works are looked at, those the library holds among them: the most one request resolves. */
const RECALL_POOL = 100;
/** The library is read in one page, as the outline does. */
const LIBRARY_PAGE = 1000;

export interface CoCitedRecallInput {
  libraryId: string;
  emit: DrEventEmitter;
  searchLibraryCache: Map<string, RetrieveResult[]>;
  tracer?: Tracer;
  signal?: AbortSignal;
}

/**
 * The works this run's papers cite most often and its library lacks, the first ten ingested into the
 * library. Skips quietly when the reference sources know too few of the papers.
 */
export async function recallCoCitedWorks(input: CoCitedRecallInput): Promise<void> {
  const { libraryId, signal } = input;
  const papers = listLibraryPapersPage(libraryId, {
    sortBy: "citationCount",
    sortDir: "desc",
    limit: LIBRARY_PAGE,
    offset: 0,
  }).papers;
  const path = await findCoCitationPath(
    papers.map((p) => ({ ...p, s2Id: getWorkS2Id(p.paperId) })),
    { limit: RECALL_LIMIT, pool: RECALL_POOL, sinceYear: null, missingOnly: true },
    signal,
  );
  const selected = path.added.slice(0, RECALL_LIMIT);
  if (selected.length === 0) {
    log.info({ module: "DeepResearch" }, `Co-cited recall: no work missing from the ${papers.length} library papers`);
    return;
  }
  log.info(
    { module: "DeepResearch" },
    `Co-cited recall: ${selected.length} of ${path.added.length} works missing from the library: ${selected
      .map((p) => p.title.slice(0, 50))
      .join(" | ")}`,
  );
  input.emit("dr_progress", { phase: "recalling_co_cited", considered: selected.length });

  // As the quick search does for the works its path adds: abstracts and journal quality, the abstract
  // being what a work keeps when no full text is found.
  await enrichPapers(selected, getSettings().onlineSearch.searchProviders, signal);
  checkHealth("embedding");
  const result = await ingestPapers(selected, libraryId, undefined, signal, input.tracer);
  throwIfEmbeddingDown(result.embedFailed);
  invalidateSearchLibraryCache(input.searchLibraryCache, [...result.ingested, ...result.skipped]);
  const missed = new Set([...result.failed.map((f) => f.title), ...result.abstractOnly.map((p) => p.title)]);
  input.emit("dr_progress", {
    phase: "co_cited_recalled",
    considered: selected.length,
    ingested: result.ingested.length,
    abstractOnly: result.abstractOnly.length,
    failed: result.failed.length,
    titles: selected.filter((p) => !missed.has(p.title)).map((p) => p.title),
  });
}
