import { createRerankerProvider } from "@/Providers/Reranker/Factory";
import { rerankDocumentsBatched } from "@/Providers/Reranker/Batched";
import { DEFAULT_RERANKER_CONCURRENCY } from "@/Providers/Reranker/RequestLimiter";
import { getSettings } from "@/Services/Settings";
import { InternalError } from "@/Lib/Errors/ApiError";
import type { CandidateEvidence } from "@/Types/Query";
import { PID, type Tracer } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";
import { buildRerankerDocuments } from "@/Services/Query/EvidenceQuality";

export const RERANKER_INPUT_VERSION = "stored-evidence-body-title-v4";

/** Rerank RRF-fused candidates, return top-N sorted by score */
export async function rerank(
  query: string,
  candidates: CandidateEvidence[],
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<CandidateEvidence[]> {
  const reranker = getSettings().reranker;
  const provider = createRerankerProvider(reranker);

  if (candidates.length === 0) return [];

  const valid = candidates.filter((c) => c.content.length > 0);
  if (valid.length === 0) return [];

  const documents = buildRerankerDocuments(valid, signal).map((content) => content.slice(0, reranker.maxInputChars));
  const span = tracer?.startSpan("rerank_api", {
    kind: "reranker",
    pid: PID.PIPELINE,
    tid: 1,
    attrs: { candidateCount: valid.length, model: reranker.model, inputVersion: RERANKER_INPUT_VERSION },
  });
  try {
    const { scores, inputTokens, usageKnownBatches, usageTotalBatches } = await rerankDocumentsBatched(
      provider,
      query,
      documents,
      { concurrency: reranker.concurrency ?? DEFAULT_RERANKER_CONCURRENCY, signal },
    );
    if (usageKnownBatches > 0) span?.setAttr("input_tokens", inputTokens);
    span?.setAttr("usage_known_batches", usageKnownBatches);
    span?.setAttr("usage_total_batches", usageTotalBatches);
    span?.setAttr("usage_complete", usageKnownBatches === usageTotalBatches);

    if (scores.length !== valid.length) {
      throw new InternalError(`Reranker score count mismatch: expected ${valid.length}, got ${scores.length}`);
    }

    const scored = valid.map((c, i) => {
      const raw = scores[i] ?? 0;
      return { ...c, rerankScore: Number.isFinite(raw) ? raw : 0 };
    });

    const sorted = scored.sort((a, b) => b.rerankScore - a.rerankScore);

    const allScores = sorted.map((s) => s.rerankScore);
    const min = allScores[allScores.length - 1] ?? 0;
    const max = allScores[0] ?? 0;
    const median = allScores[Math.floor(allScores.length / 2)] ?? 0;
    span?.setAttr("scoreMin", min);
    span?.setAttr("scoreMax", max);
    span?.setAttr("scoreMedian", median);
    log.debug(
      { module: "Reranker" },
      `${valid.length} scored | min=${min.toFixed(3)} med=${median.toFixed(3)} max=${max.toFixed(3)}`,
    );

    return sorted;
  } catch (err) {
    span?.setStatus("error");
    throw err;
  } finally {
    span?.end();
  }
}
