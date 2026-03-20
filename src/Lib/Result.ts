/**
 * Result monad for explicit error handling.
 *
 * Two legal error propagation patterns:
 * 1. throw — unrecoverable fatal errors
 * 2. Result<T> — expected failures (provider cascade, step fallback)
 *
 * Forbidden: silent catch-and-return-default, empty catch blocks
 */

export type Result<T, E = Error> = { ok: true; data: T } | { ok: false; error: E };

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function fail<T>(error: Error): Result<T> {
  return { ok: false, error };
}

/** Wrap a promise into a Result — catches thrown errors into { ok: false } */
export async function safeAwait<T>(promise: Promise<T>): Promise<Result<T>> {
  try {
    return ok(await promise);
  } catch (error) {
    return fail(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Try tasks in order, returning the first success.
 * All failures are logged with contextName prefix.
 */
export async function runWithFallback<T>(
  tasks: Array<() => Promise<Result<T>>>,
  contextName: string,
): Promise<Result<T>> {
  const errors: Error[] = [];
  for (const task of tasks) {
    const result = await task();
    if (result.ok) return result;
    errors.push(result.error);
    console.warn(`[${contextName}] Fallback: ${result.error.message}`);
  }
  return fail(new Error(`All fallbacks failed for ${contextName}: ${errors.map((e) => e.message).join(" | ")}`));
}
