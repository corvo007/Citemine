import { getRerankerProvider } from "@/Services/ProviderInstances";
import { getSettings } from "@/Services/Settings";
import { InternalError } from "@/Lib/ApiError";
import type { CandidateEvidence } from "@/Types/Query";
import { log } from "@/Lib/Logger";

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
  const rerankStart = Date.now();
  const scores = await getRerankerProvider().rerank(query, documents, signal);
  const rerankMs = Date.now() - rerankStart;

  if (scores.length !== valid.length) {
    throw new InternalError(`Reranker score count mismatch: expected ${valid.length}, got ${scores.length}`);
  }

  const scored = valid.map((c, i) => {
    const raw = scores[i] ?? 0;
    return { ...c, rerankScore: Number.isFinite(raw) ? raw : 0 };
  });

  // Sort by reranker score but do NOT truncate here — the position-aware blending
  // in QueryExecutor needs to see ALL scored candidates (including cross-language ones
  // that reranker scores low but RRF ranked high). Truncation happens after blending.
  const sorted = scored.sort((a, b) => b.rerankScore - a.rerankScore);

  // Observability: log input/output count, score distribution, latency
  const allScores = sorted.map((s) => s.rerankScore);
  const min = allScores[allScores.length - 1] ?? 0;
  const max = allScores[0] ?? 0;
  const median = allScores[Math.floor(allScores.length / 2)] ?? 0;
  log.debug(
    { module: "Reranker" },
    `${valid.length} scored, ${rerankMs}ms | scores: min=${min.toFixed(3)} med=${median.toFixed(3)} max=${max.toFixed(3)}`,
  );

  return sorted;
}
