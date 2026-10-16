import { createHash } from "node:crypto";
import { getSettings } from "@/Services/Settings";

/** Only the digest enters cache keys; credentials and endpoints are never exposed. */
export function getLocalSearchConfigIdentity(): string {
  const { embedding, reranker, retrieval } = getSettings();
  return createHash("sha256")
    .update(JSON.stringify({ policyVersion: 1, embedding, reranker, retrieval }))
    .digest("hex");
}
