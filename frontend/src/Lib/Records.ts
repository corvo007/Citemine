/** An SSE payload or other untyped value as a plain object; anything else reads as empty. */
export function asRecord(data: unknown): Record<string, unknown> {
  return data != null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}
