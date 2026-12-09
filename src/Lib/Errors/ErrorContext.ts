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
 * What an error says, for the page, the run record or a tool result. An AggregateError (p-map,
 * Promise.any, a connection tried over IPv4 and IPv6) has an empty message: its inner errors say it.
 */
export function errorText(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  if (err.message) return err.message;
  if (err instanceof AggregateError) {
    const inner = [...new Set(err.errors.map(errorText).filter((text) => text !== ""))];
    if (inner.length > 0) return inner.join("; ");
  }
  return err.name;
}

/**
 * The system error code under a client's own wording ("Connection error." → "fetch failed" →
 * ECONNREFUSED, ENOTFOUND, a TLS code), which is what says why a request never reached the service.
 * Only the code: the system message names the host, and errors never show it (user, 12-03).
 */
export function systemErrorCode(err: Error): string | null {
  let current: unknown = err;
  for (let depth = 0; current instanceof Error && depth < 6; depth++, current = current.cause) {
    if ("code" in current && typeof current.code === "string") return current.code;
    if (current instanceof AggregateError) {
      for (const inner of current.errors) {
        if (inner instanceof Error && "code" in inner && typeof inner.code === "string") return inner.code;
      }
    }
  }
  return null;
}
