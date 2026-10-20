import { createRerankerProvider } from "@/Providers/Reranker/Factory";
import { getSettings } from "@/Services/Settings";
import { ConflictError, InternalError } from "@/Lib/ApiError";
import type { CandidateEvidence } from "@/Types/Query";
import { PID, type Tracer } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";
import pMap from "p-map";
import { buildRerankerDocuments } from "@/Services/Query/EvidenceQuality";

// Keep passage batches below the configured provider timeout; scores are per pair.
const RERANK_BATCH_SIZE = 32;
const RERANK_CONCURRENCY = 2;
export const RERANKER_INPUT_VERSION = "stored-evidence-body-qwen-title-v2";

/** Rerank RRF-fused candidates, return top-N sorted by score */
export async function rerank(
  query: string,
  candidates: CandidateEvidence[],
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<CandidateEvidence[]> {
  const reranker = getSettings().reranker;
  const configIdentity = JSON.stringify(reranker);
  const provider = createRerankerProvider(reranker);
  const assertConfiguration = (): void => {
    if (JSON.stringify(getSettings().reranker) !== configIdentity) {
      throw new ConflictError("Reranker configuration changed during scoring; discard results");
    }
  };

  if (candidates.length === 0) return [];

  const valid = candidates.filter((c) => c.content.length > 0);
  if (valid.length === 0) return [];

  const includeTitle = reranker.model.includes("Qwen3-Reranker");
  const documents = buildRerankerDocuments(valid, signal, includeTitle).map((content) =>
    content.slice(0, reranker.maxInputChars),
  );
  const span = tracer?.startSpan("rerank_api", {
    kind: "reranker",
    pid: PID.PIPELINE,
    tid: 1,
    attrs: { candidateCount: valid.length, model: reranker.model, inputVersion: RERANKER_INPUT_VERSION, includeTitle },
  });
  try {
    let inputTokens = 0;
    let usageKnownBatches = 0;
    const batches = Array.from({ length: Math.ceil(documents.length / RERANK_BATCH_SIZE) }, (_, i) =>
      documents.slice(i * RERANK_BATCH_SIZE, (i + 1) * RERANK_BATCH_SIZE),
    );
    const scores = (
      await pMap(
        batches,
        async (batch) => {
          signal?.throwIfAborted();
          assertConfiguration();
          const values = await provider.rerank(query, batch, signal, (usage) => {
            inputTokens += usage.inputTokens;
            usageKnownBatches++;
          });
          assertConfiguration();
          if (values.length !== batch.length || values.some((value) => !Number.isFinite(value))) {
            throw new InternalError("Reranker returned incomplete or non-finite batch scores");
          }
          return values;
        },
        { concurrency: RERANK_CONCURRENCY },
      )
    ).flat();
    signal?.throwIfAborted();
    assertConfiguration();
    if (usageKnownBatches > 0) span?.setAttr("input_tokens", inputTokens);
    span?.setAttr("usage_known_batches", usageKnownBatches);
    span?.setAttr("usage_total_batches", batches.length);
    span?.setAttr("usage_complete", usageKnownBatches === batches.length);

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
