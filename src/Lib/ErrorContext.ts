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
