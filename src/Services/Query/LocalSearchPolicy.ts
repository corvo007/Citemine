import { createHash } from "node:crypto";
import { getSettings } from "@/Services/Settings";
import { getEmbeddingCompatibility } from "@/Services/Ingestion/EmbeddingProvenance";
import { ConflictError } from "@/Lib/ApiError";

function readSettingsPolicy() {
  const { embedding, reranker, retrieval } = getSettings();
  return { policyVersion: 4, embedding, reranker, retrieval };
}

/** Only the digest enters cache keys; credentials and endpoints are never exposed. */
export function getLocalSearchConfigIdentity(): string {
  const policy = readSettingsPolicy();
  const { completedFingerprint } = getEmbeddingCompatibility(policy.embedding, policy.retrieval.skipImages);
  return createHash("sha256")
    .update(JSON.stringify({ ...policy, completedFingerprint }))
    .digest("hex");
}

/** Settings only: an FTS-only acquisition may establish its first completed vectors. */
export function getLocalSearchSettingsIdentity(): string {
  return createHash("sha256").update(JSON.stringify(readSettingsPolicy())).digest("hex");
}

/** ANN generation checks remain with captureEmbeddingRead, independently of settings. */
export function assertLocalSearchSettingsUnchanged(expected: string): void {
  if (getLocalSearchSettingsIdentity() !== expected) {
    throw new ConflictError("Search configuration changed during retrieval; retry the query");
  }
}
