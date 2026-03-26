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
