/** Context ID for full-text evidence — shared by EvidenceBuilder and AnswerPrompt. Idempotent: already-prefixed IDs pass through unchanged. */
export function ctxId(objectId: string): string {
  return objectId.startsWith("ctx-") ? objectId : `ctx-${objectId}`;
}

/** Context ID for metadata-only fallback — shared by EvidenceBuilder and AnswerPrompt */
export function metaId(index: number): string {
  return `meta-${index + 1}`;
}
