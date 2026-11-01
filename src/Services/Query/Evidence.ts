import { z } from "zod";
import type { CandidateEvidence } from "@/Types/Query";
import { log } from "@/Lib/Logger";

/** Context ID for full-text evidence — shared by EvidenceBuilder and AnswerPrompt. Idempotent: already-prefixed IDs pass through unchanged. */
export function ctxId(objectId: string): string {
  return objectId.startsWith("ctx-") ? objectId : `ctx-${objectId}`;
}

/** Context ID for metadata-only fallback — shared by EvidenceBuilder and AnswerPrompt */
export function metaId(index: number): string {
  return `meta-${index + 1}`;
}

/** Best available score: rerank if present, else RRF */
export function effectiveScore(c: CandidateEvidence): number {
  return c.rerankScore ?? c.rrfScore;
}

/** Human-readable quality tier labels (1=top … 4=low) */
export const TIER_LABELS: Record<number, string> = { 1: "top", 2: "high", 3: "medium", 4: "low" };

// Built once: safeParseAuthors runs for every evidence row a search or a history page returns.
const authorListSchema = z.array(z.string());

/** Safely parse JSON-encoded authors array */
export function safeParseAuthors(authors: string | null | undefined): string[] | null {
  if (authors == null) return null;
  try {
    return authorListSchema.parse(JSON.parse(authors));
  } catch {
    log.warn({ module: "Evidence" }, `Malformed authors JSON: ${authors.slice(0, 100)}`);
    return null;
  }
}
