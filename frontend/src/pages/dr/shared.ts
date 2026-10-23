export function asRecord(data: unknown): Record<string, unknown> {
  return data != null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

export function stringifyCompact(data: unknown): string {
  if (typeof data === "string") return data;
  return JSON.stringify(data, null, 2);
}

export function readText(data: Record<string, unknown>): string {
  return typeof data.text === "string" ? data.text : "";
}

export function readNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function formatMs(ms: number): string {
  const total = Math.round(ms / 1000);
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export function formatCost(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function isAbortLike(err: unknown): boolean {
  return (err instanceof DOMException || err instanceof Error) && err.name === "AbortError";
}

export function readError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
