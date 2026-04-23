import { getRerankerProvider } from "@/Services/ProviderInstances";
import { getSettings } from "@/Services/Settings";
import { InternalError } from "@/Lib/ApiError";
import type { CandidateEvidence } from "@/Types/Query";
import { PID, type Tracer } from "@/Lib/Tracer";

/** Rerank RRF-fused candidates, return top-N sorted by score */
export async function rerank(
  query: string,
  candidates: CandidateEvidence[],
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<CandidateEvidence[]> {
  const reranker = getSettings().reranker;

  if (candidates.length === 0) return [];

  const valid = candidates.filter((c) => c.content.length > 0);
  if (valid.length === 0) return [];

  const documents = valid.map((c) => c.content.slice(0, reranker.maxInputChars));
  const span = tracer?.startSpan("rerank_api", {
    kind: "reranker",
    pid: PID.PIPELINE,
    tid: 1,
    attrs: { candidateCount: valid.length },
  });
  try {
    const scores = await getRerankerProvider().rerank(query, documents, signal);

    if (scores.length !== valid.length) {
      throw new InternalError(`Reranker score count mismatch: expected ${valid.length}, got ${scores.length}`);
    }

    const scored = valid.map((c, i) => {
      const raw = scores[i] ?? 0;
      return { ...c, rerankScore: Number.isFinite(raw) ? raw : 0 };
    });

    const sorted = scored.sort((a, b) => b.rerankScore - a.rerankScore);

    const allScores = sorted.map((s) => s.rerankScore);
    span?.setAttr("scoreMin", allScores[allScores.length - 1] ?? 0);
    span?.setAttr("scoreMax", allScores[0] ?? 0);
    span?.setAttr("scoreMedian", allScores[Math.floor(allScores.length / 2)] ?? 0);

    return sorted;
  } catch (err) {
    span?.setStatus("error");
    throw err;
  } finally {
    span?.end();
  }
}
