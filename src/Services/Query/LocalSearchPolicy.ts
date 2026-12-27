import { createHash } from "node:crypto";
import { getSettings } from "@/Services/Settings";
import { getEmbeddingCompatibility } from "@/Services/Ingestion/EmbeddingProvenance";

function readSettingsPolicy() {
  const { embedding, reranker, retrieval } = getSettings();
  return { policyVersion: 6, embedding, reranker, retrieval };
}

/** Only the digest enters cache keys; credentials and endpoints are never exposed. */
export function getLocalSearchConfigIdentity(): string {
  const policy = readSettingsPolicy();
  const { completedFingerprint } = getEmbeddingCompatibility(policy.embedding, policy.retrieval.skipImages);
  return createHash("sha256")
    .update(JSON.stringify({ ...policy, completedFingerprint }))
    .digest("hex");
}
