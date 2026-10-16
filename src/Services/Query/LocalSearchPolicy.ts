import { createHash } from "node:crypto";
import { getSettings } from "@/Services/Settings";
import { getEmbeddingCompatibility } from "@/Services/Ingestion/EmbeddingProvenance";

/** Only the digest enters cache keys; credentials and endpoints are never exposed. */
export function getLocalSearchConfigIdentity(): string {
  const { embedding, reranker, retrieval } = getSettings();
  const { completedFingerprint } = getEmbeddingCompatibility(embedding, retrieval.skipImages);
  return createHash("sha256")
    .update(JSON.stringify({ policyVersion: 2, embedding, reranker, retrieval, completedFingerprint }))
    .digest("hex");
}
