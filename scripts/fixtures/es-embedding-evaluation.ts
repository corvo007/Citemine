import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { getSettings } from "../../src/Services/Settings";
import { getReadTableName } from "../../src/Lib/EmbeddingTableRouter";
import { createEmbeddingIdentity, embeddingIdentityFingerprint } from "../../src/Lib/EmbeddingIdentity";
import {
  captureEmbeddingRead,
  assertEmbeddingReadUnchanged,
  getEmbeddingCompatibility,
} from "../../src/Services/Ingestion/EmbeddingProvenance";
import type { z } from "zod";
import type { vectorCacheSchema } from "./es-benchmark-types";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const policyHash = () =>
  hash(
    [
      "src/Lib/EmbeddingIdentity.ts",
      "src/Lib/EmbeddingInput.ts",
      "src/Providers/Embedding/Factory.ts",
      "src/Providers/Embedding/OpenAICompatible.ts",
      "src/Providers/Embedding/VLLMMessages.ts",
    ]
      .map((path) => readFileSync(path, "utf8"))
      .join("\n"),
  );

/** Frozen historical vectors remain usable only as explicitly labelled diagnostic baselines. */
export function captureBenchmarkEmbedding(strict: boolean) {
  const settings = getSettings();
  const { apiKey: _key, baseUrl: endpoint, ...publicConfig } = settings.embedding;
  const modelFingerprint = hash(JSON.stringify({ ...publicConfig, endpointHash: hash(endpoint) }));
  const compatibility = getEmbeddingCompatibility(settings.embedding, settings.retrieval.skipImages);
  const snapshot = strict ? captureEmbeddingRead(settings.embedding, settings.retrieval.skipImages) : null;
  const cacheIdentity = {
    embeddingIdentityFingerprint: embeddingIdentityFingerprint(
      createEmbeddingIdentity(settings.embedding, settings.retrieval.skipImages),
    ),
    embeddingPolicyHash: policyHash(),
  };
  const metadata = {
    mode: strict ? "strict-completed" : "frozen-baseline",
    activeTable: getReadTableName(),
    configuredFingerprint: compatibility.fingerprint,
    completedFingerprint: compatibility.completedFingerprint,
    compatible: compatibility.compatible,
    verificationScope: strict
      ? "Completed vector identity matches implemented input policy; semantic relevance and provider weight stability are not certified."
      : "Frozen snapshot only; vector assignments and semantic correctness are not verified. Historical corrupted vectors are permitted.",
  };
  function assertUnchanged(): void {
    const current = getSettings();
    const actual = getEmbeddingCompatibility(current.embedding, current.retrieval.skipImages);
    if (
      actual.fingerprint !== compatibility.fingerprint ||
      actual.completedFingerprint !== compatibility.completedFingerprint ||
      getReadTableName() !== metadata.activeTable ||
      policyHash() !== cacheIdentity.embeddingPolicyHash
    )
      throw new Error("Benchmark embedding configuration, completed identity, table or input source changed");
    if (snapshot != null) assertEmbeddingReadUnchanged(snapshot, current.embedding, current.retrieval.skipImages);
  }
  function assertCache(cache: z.infer<typeof vectorCacheSchema>): void {
    if (cache.modelFingerprint !== modelFingerprint || cache.dimensions !== settings.embedding.dimensions)
      throw new Error("Query-vector cache configuration or dimensions differ");
    const hasIdentity = cache.embeddingIdentityFingerprint != null || cache.embeddingPolicyHash != null;
    if (
      (strict || hasIdentity) &&
      (cache.embeddingIdentityFingerprint !== cacheIdentity.embeddingIdentityFingerprint ||
        cache.embeddingPolicyHash !== cacheIdentity.embeddingPolicyHash)
    )
      throw new Error("Query-vector cache has no matching input-policy identity; preserve it and use a fresh cache");
    if (new Set(cache.queries.map((query) => query.queryId)).size !== cache.queries.length)
      throw new Error("Duplicate query IDs in vector cache");
  }
  return { settings, modelFingerprint, cacheIdentity, metadata, assertUnchanged, assertCache };
}
