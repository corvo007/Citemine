/** Attach diagnostic ownership without losing error subclasses, retry flags or abort semantics. */
export function withErrorContext(err: unknown, source: string): Error {
  const error = err instanceof Error ? err : new Error(String(err));
  if (error.name === "AbortError") return error;
  // A copy, never the original: one rejected promise (e.g. opening LanceDB) can fail several runs at
  // once, and each names its own step. Same prototype and own fields, so subclasses and flags hold.
  const contextual: Error = Object.assign(Object.create(Object.getPrototypeOf(error)), error);
  contextual.message = `[${source}] ${error.message}`;
  contextual.stack = error.stack;
  contextual.cause = error;
  return contextual;
}

/**
 * The system error code under a client's own wording ("Connection error." → "fetch failed" →
 * ECONNREFUSED, ENOTFOUND, a TLS code), which is what says why a request never reached the service.
 * Only the code: the system message names the host, and errors never show it (user, 12-03).
 */
export function systemErrorCode(err: Error): string | null {
  let cause = err.cause;
  for (let depth = 0; cause instanceof Error && depth < 5; depth++, cause = cause.cause) {
    if ("code" in cause && typeof cause.code === "string") return cause.code;
  }
  return null;
}
