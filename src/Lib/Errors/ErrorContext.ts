/** Attach diagnostic ownership without losing error subclasses, retry flags or abort semantics. */
export function withErrorContext(err: unknown, source: string): Error {
  const error = err instanceof Error ? err : new Error(errorText(err));
  if (error.name === "AbortError") return error;
  // A copy, never the original: one rejected promise (e.g. opening LanceDB) can fail several runs at
  // once, and each names its own step.
  return relabeledError(error, `[${source}] ${errorText(error)}`);
}

/**
 * A copy of `error` saying `message`, with the original as its cause: same class, name, stack and own
 * fields (an ApiError's code and retry flag, an AggregateError's inner errors), and never a throw.
 * A DOMException keeps its name and code on internal state no copy can carry (its `message` and `name`
 * are getters that refuse any other object), so it is rebuilt as a new one of the same name.
 */
export function relabeledError(error: Error, message: string): Error {
  if (error instanceof DOMException) {
    const rebuilt = new DOMException(message, error.name);
    Object.defineProperty(rebuilt, "cause", { value: error, writable: true, configurable: true });
    rebuilt.stack = error.stack;
    return rebuilt;
  }
  // A real Error underneath, so native-error checks (util.types.isNativeError, Error.isError) still
  // pass; its own fields are copied as descriptors, which Object.assign skips when not enumerable.
  const copy = new Error(message, { cause: error });
  Object.setPrototypeOf(copy, Object.getPrototypeOf(error));
  const { message: _message, stack: _stack, cause: _cause, ...fields } = Object.getOwnPropertyDescriptors(error);
  Object.defineProperties(copy, fields);
  copy.stack = error.stack;
  return copy;
}

/** A thrown value that is not an Error, as text; an object without a prototype has no toString to call. */
function thrownValueText(value: unknown): string {
  if (typeof value !== "object" || value === null || typeof Reflect.get(value, "toString") === "function")
    return String(value);
  return Object.prototype.toString.call(value);
}

/**
 * What an error says, for the page, the run record or a tool result. An AggregateError (p-map,
 * Promise.any, a connection tried over IPv4 and IPv6) has an empty message: its inner errors say it.
 */
export function errorText(err: unknown): string {
  if (!(err instanceof Error)) return thrownValueText(err);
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
