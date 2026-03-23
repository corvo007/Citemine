import { rerankCandidates } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import { InternalError } from "@/Lib/ApiError";
import type { CandidateEvidence } from "@/Types/Query";
import type { RerankerConfig } from "@/Types/Settings";

/** Rerank RRF-fused candidates via vLLM, return top-N */
export async function rerank(
  query: string,
  candidates: CandidateEvidence[],
  rerankerConfig?: RerankerConfig,
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  const reranker = rerankerConfig ?? getSettings().reranker;

  if (candidates.length === 0) return [];

  // Filter out empty-content candidates (e.g. ANN results with missing DB content)
  const valid = candidates.filter((c) => c.content.length > 0);
  if (valid.length === 0) return [];

  // Truncate to stay within reranker context window (~4096 tokens)
  // CJK: ~1.5 chars/token, Latin: ~4 chars/token → 4000 chars is safe for both
  const documents = valid.map((c) => c.content.slice(0, reranker.maxInputChars));
  const scores = await rerankCandidates(query, documents, reranker, signal);

  if (scores.length !== valid.length) {
    throw new InternalError(`Reranker score count mismatch: expected ${valid.length}, got ${scores.length}`);
  }

  const scored = valid.map((c, i) => ({
    ...c,
    rerankScore: scores[i] ?? 0,
  }));

  return scored.sort((a, b) => b.rerankScore - a.rerankScore).slice(0, reranker.topN);
}
