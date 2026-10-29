/** Attach diagnostic ownership without losing error subclasses, retry flags or abort semantics. */
export function withErrorContext(err: unknown, source: string): Error {
  const error = err instanceof Error ? err : new Error(String(err));
  if (error.name === "AbortError") return error;
  error.message = `[${source}] ${error.message}`;
  return error;
}
