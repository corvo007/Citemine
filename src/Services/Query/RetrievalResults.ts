import { FILTERABLE_DISCOURSE_FUNCTIONS, discourseBit } from "@/Types/Discourse";
import { ConflictError } from "@/Lib/Errors/ApiError";
import { batchGetPaperSummaries, batchGetReadingLocations } from "@/Services/Library/PaperRepository";
import type { CandidateEvidence } from "@/Types/Query";
import { retrieveResultSchema, type RetrieveResult } from "@/Types/Library";

/** Shared MCP/DR result projection: chunkIndex is a source locator, never a search rank. */
/**
 * `nameSentenceFunctions`: the search was narrowed by sentence function, so each result says which of the
 * filterable functions the classifier labelled in it.
 */
export function buildRetrieveResults(
  candidates: CandidateEvidence[],
  signal?: AbortSignal,
  nameSentenceFunctions = false,
): RetrieveResult[] {
  signal?.throwIfAborted();
  const workIds = [...new Set(candidates.map((candidate) => candidate.workId))];
  const locations = batchGetReadingLocations(
    candidates.map((candidate) => ({ viewId: candidate.viewId, workId: candidate.workId })),
    signal,
  );
  const metadata = batchGetPaperSummaries(workIds);
  return candidates.map((candidate) => {
    signal?.throwIfAborted();
    const location = locations.get(candidate.viewId);
    if (
      location == null ||
      location.objectId !== candidate.objectId ||
      location.workId !== candidate.workId ||
      location.content !== candidate.content
    ) {
      throw new ConflictError("Search evidence changed before its reading location was resolved; retry the query");
    }
    const meta = metadata.get(candidate.workId);
    return retrieveResultSchema.parse({
      objectId: candidate.objectId,
      paperId: candidate.workId,
      chunkIndex: location.chunkIndex,
      content: candidate.content,
      score: candidate.rerankScore ?? candidate.rrfScore,
      paperTitle: meta?.title ?? "",
      authors: meta?.authors ?? [],
      journal: meta?.journal ?? "",
      year: meta?.year ?? 0,
      doi: meta?.doi ?? null,
      pmid: meta?.pmid ?? null,
      impactFactor: meta?.impactFactor ?? null,
      quartile: meta?.quartile ?? null,
      chunkType:
        candidate.objectType === "table"
          ? "table"
          : candidate.objectType === "chart" || candidate.objectType === "diagram"
            ? "figure_caption"
            : "text",
      pageNumber: candidate.pageNum,
      ...(nameSentenceFunctions
        ? {
            sentenceFunctions: FILTERABLE_DISCOURSE_FUNCTIONS.filter(
              (label) => ((candidate.discourseMask ?? 0) & discourseBit(label)) !== 0,
            ),
          }
        : {}),
      fullTextAvailable: meta?.fullTextAvailable ?? true,
      fulltextSource: meta?.fulltextSource ?? null,
    });
  });
}
