import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import pMap from "p-map";
import { z } from "zod";
import { getSettings } from "@/Services/Settings";
import { buildRerankerDocuments } from "@/Services/Query/EvidenceQuality";
import { rerank, RERANKER_INPUT_VERSION } from "@/Services/Query/Reranker";
import type { CandidateEvidence } from "@/Types/Query";
import { sha256 } from "./es-projection";

const rowSchema = z.object({
  key: z.string(),
  queryHash: z.string(),
  bodyHash: z.string(),
  configHash: z.string(),
  policyHash: z.string(),
  inputVersion: z.string(),
  score: z.number().finite(),
});
const cacheSchema = z.object({ version: z.literal(1), rows: z.array(rowSchema) });
const sourceFiles = [
  "src/Services/Query/Reranker.ts",
  "src/Services/Query/EvidenceQuality.ts",
  "src/Lib/EvidenceViewPolicy.ts",
  "src/Lib/ChunkFilter.ts",
  "src/Providers/Reranker/Factory.ts",
  "src/Providers/Reranker/OpenAICompatible.ts",
  "src/Providers/Reranker/VLLMScore.ts",
  "src/Lib/RerankerScores.ts",
];
export async function scoreEvidenceUnion(
  query: string,
  candidates: CandidateEvidence[],
  path: string,
  signal?: AbortSignal,
) {
  const config = getSettings().reranker;
  if (config.provider === "vllm")
    throw new Error("This exact-body cache excludes adaptive VLLM context-limit truncation");
  const configHash = sha256(JSON.stringify(config));
  const policyHash = sha256(JSON.stringify(sourceFiles.map((file) => ({ file, hash: sha256(readFileSync(file)) }))));
  const queryHash = sha256(query),
    inputVersion = RERANKER_INPUT_VERSION;
  const rows = existsSync(path) ? cacheSchema.parse(JSON.parse(readFileSync(path, "utf8"))).rows : [];
  const cache = new Map(rows.map((row) => [row.key, row]));
  if (cache.size !== rows.length) throw new Error("Duplicate reranker cache keys");
  for (const { key, score: _score, ...identity } of rows)
    if (key !== sha256(JSON.stringify(identity))) throw new Error("Reranker cache identity is invalid");
  const bodies = buildRerankerDocuments(candidates, signal).map((body) => body.slice(0, config.maxInputChars));
  const keys = candidates.map((candidate, i) => {
    const bodyHash = sha256(z.string().parse(bodies[i]));
    const identity = { queryHash, bodyHash, configHash, policyHash, inputVersion };
    return { key: sha256(JSON.stringify(identity)), identity, candidate };
  });
  const unique = [...new Map(keys.map((entry) => [entry.key, entry])).values()].sort((a, b) =>
    a.key.localeCompare(b.key),
  );
  const missing = unique.filter((entry) => !cache.has(entry.key));
  const batches = Array.from({ length: Math.ceil(missing.length / 32) }, (_, i) => missing.slice(i * 32, (i + 1) * 32));
  function assertUnchanged() {
    signal?.throwIfAborted();
    if (
      sha256(JSON.stringify(getSettings().reranker)) !== configHash ||
      policyHash !== sha256(JSON.stringify(sourceFiles.map((file) => ({ file, hash: sha256(readFileSync(file)) }))))
    )
      throw new Error("Reranker configuration/input policy changed during scoring");
  }
  await pMap(
    batches,
    async (batch) => {
      assertUnchanged();
      const scored = await rerank(
        query,
        batch.map((entry) => entry.candidate),
        signal,
      );
      assertUnchanged();
      const byView = new Map(scored.map((candidate) => [candidate.viewId, candidate]));
      for (const entry of batch) {
        const score = z.number().finite().parse(byView.get(entry.candidate.viewId)?.rerankScore);
        cache.set(entry.key, rowSchema.parse({ key: entry.key, ...entry.identity, score }));
      }
      // No await between serialization and rename: concurrent completed batches cannot overwrite a newer map.
      writeFileSync(
        `${path}.tmp`,
        JSON.stringify(cacheSchema.parse({ version: 1, rows: [...cache.values()] })) + "\n",
        { mode: 0o600 },
      );
      renameSync(`${path}.tmp`, path);
    },
    { concurrency: 2 },
  );
  assertUnchanged();
  const scores = new Map<string, number>();
  for (const entry of keys) {
    const score = z.number().finite().parse(cache.get(entry.key)?.score);
    const previous = scores.get(entry.candidate.viewId);
    if (previous !== undefined && previous !== score) throw new Error("Same view has inconsistent reranker inputs");
    scores.set(entry.candidate.viewId, score);
  }
  return {
    scores,
    newPairs: missing.length,
    cachedPairs: unique.length - missing.length,
    identity: { configHash, policyHash, inputVersion, queryHash },
  };
}
