import { getRerankerProvider } from "@/Services/ProviderInstances";
import { getSettings } from "@/Services/Settings";
import { InternalError } from "@/Lib/ApiError";
import type { CandidateEvidence } from "@/Types/Query";

/** Rerank RRF-fused candidates, return top-N sorted by score */
export async function rerank(
  query: string,
  candidates: CandidateEvidence[],
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  const reranker = getSettings().reranker;

  if (candidates.length === 0) return [];

  // Filter out empty-content candidates (e.g. ANN results with missing DB content)
  const valid = candidates.filter((c) => c.content.length > 0);
  if (valid.length === 0) return [];

  const documents = valid.map((c) => c.content.slice(0, reranker.maxInputChars));
  const scores = await getRerankerProvider().rerank(query, documents, signal);

  if (scores.length !== valid.length) {
    throw new InternalError(`Reranker score count mismatch: expected ${valid.length}, got ${scores.length}`);
  }

  const scored = valid.map((c, i) => {
    const raw = scores[i] ?? 0;
    return { ...c, rerankScore: Number.isFinite(raw) ? raw : 0 };
  });

  return scored.sort((a, b) => b.rerankScore - a.rerankScore).slice(0, reranker.topN);
}
