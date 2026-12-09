import { isApiError, ProviderError, ServiceUnavailableError, TimeoutError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import { checkHealth, recordFailure, recordSuccess } from "@/Lib/Errors/ServiceHealth";
import { systemErrorCode } from "@/Lib/Errors/ErrorContext";

function defaultShouldRetry(err: Error): boolean {
  // User-initiated abort (AbortController.abort) → never retry
  // Timeout (AbortSignal.timeout) produces DOMException name="TimeoutError",
  // which should be wrapped as ApiError TimeoutError (retryable=true) before reaching here.
  // If a raw DOMException "TimeoutError" leaks through, it falls to `return true`.
  if (err.name === "AbortError") return false;
  if (isApiError(err) && !err.retryable) return false;
  return true;
}

/** Retry with exponential backoff */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: {
    attempts?: number;
    baseDelayMs?: number;
    label?: string;
    shouldRetry?: (err: Error) => boolean;
    signal?: AbortSignal;
    service?: string;
    /** First wait after a RATE_LIMITED failure that names no wait, doubling per attempt up to 60 s (default 10 s) */
    rateLimitFloorMs?: number;
  } = {},
): Promise<T> {
  const {
    attempts = 3,
    baseDelayMs = 500,
    label = "operation",
    shouldRetry,
    signal,
    service,
    rateLimitFloorMs = 10_000,
  } = options;
  const shouldRetryFn = shouldRetry ?? defaultShouldRetry;

  if (service != null) checkHealth(service);

  for (let i = 0; i < attempts; i++) {
    if (signal != null && signal.aborted) throw makeAbortError(label);
    try {
      const result = await fn();
      if (service != null) recordSuccess(service);
      return result;
    } catch (err) {
      const isLast = i === attempts - 1;
      const error = err instanceof Error ? err : new Error(String(err));
      if (service != null) recordFailure(service, error);

      if (isLast || !shouldRetryFn(error)) {
        throw isLast ? wrapFinalError(err, label) : err;
      }
      if (signal != null && signal.aborted) throw makeAbortError(label);

      const exponentialDelay = baseDelayMs * 2 ** i + Math.random() * baseDelayMs;
      // A provider that says how long to wait (Retry-After, OpenAlex's retryAfter) is retried after that
      // wait: OpenAlex's per-second limit asks for under a second, and a floor on top pushed the retry past
      // the search stage's deadline. A 429 without one usually means a quota window, where a retry after
      // a few seconds only burns the remaining attempts: the first retry waits 10 s, the next 20 s (a
      // provider whose limit is per second passes its own floor).
      const wait = isApiError(error) ? error.details?.["retryAfterMs"] : undefined;
      const retryAfterMs = typeof wait === "number" ? wait : null;
      const baseFloor =
        isApiError(error) && error.code === "RATE_LIMITED" && retryAfterMs == null
          ? Math.min(60_000, rateLimitFloorMs * 2 ** i)
          : 0;
      const rateLimitFloor = baseFloor > 0 ? baseFloor + Math.random() * Math.min(3_000, baseFloor * 0.3) : 0;
      const delay = Math.max(exponentialDelay, retryAfterMs ?? 0, rateLimitFloor);
      log.warn(
        { module: "Retry" },
        `${label} failed (attempt ${i + 1}/${attempts}), retrying in ${delay.toFixed(0)}ms: ${error.message}`,
      );
      await abortableSleep(delay, signal);
    }
  }

  throw new Error("unreachable");
}

/** A Retry-After header (seconds, or an HTTP date) as the milliseconds to wait from now; null when absent or unreadable. */
export function parseRetryAfter(value: string | null): number | null {
  if (value == null) return null;
  const trimmed = value.trim();
  const ms = /^\d+$/u.test(trimmed) ? Number(trimmed) * 1000 : Date.parse(trimmed) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : null;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal != null && signal.aborted) return Promise.reject(makeAbortError("sleep"));
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(makeAbortError("sleep"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Poll `ready()` up to `timeoutMs` so short native worker calls can unwind before termination. */
export async function waitUntil(ready: () => boolean, timeoutMs: number, intervalMs = 25): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!ready() && Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(intervalMs, Math.max(1, deadline - Date.now()))));
  }
  return ready();
}

/**
 * Create an Error with name "AbortError" — matches App.ts global handler check
 * without importing PipelineContext (which would create circular deps).
 */
function makeAbortError(label: string): Error {
  const err = new Error(`${label} aborted`);
  err.name = "AbortError";
  return err;
}

/**
 * On final retry failure, wrap raw network/timeout errors into structured ApiError types.
 * Every external call goes through withRetry, so raw errors that exhaust their retries are
 * wrapped here; errors rejected early by shouldRetry (AbortError, non-retryable ApiError)
 * are already structured and pass through unchanged.
 */
function wrapFinalError(err: unknown, label: string): Error {
  // Already an ApiError — pass through
  if (err instanceof ProviderError || err instanceof ServiceUnavailableError || err instanceof TimeoutError) {
    return err;
  }

  const message = err instanceof Error ? err.message : String(err);
  // Node's fetch says only "fetch failed"; the reason is the system code under it.
  const systemCode = err instanceof Error ? systemErrorCode(err) : null;

  // Connection refused / DNS resolution / reset / stream terminated → 503, saying which of them.
  const dropped =
    ["ECONNREFUSED", "ENOTFOUND", "ECONNRESET"].find((code) => code === systemCode || message.includes(code)) ??
    (message === "terminated" || message.includes("other side closed") ? message : undefined);
  if (dropped != null) {
    return new ServiceUnavailableError(`${label}: connection failed (${dropped})`, label, { originalError: message });
  }

  // Timeout → 504 Gateway Timeout
  if (message.includes("ETIMEDOUT") || message.includes("timeout") || message.includes("TimeoutError")) {
    return new TimeoutError(`${label}: request timed out`, label, { originalError: message });
  }

  // Abort — preserve abort semantics
  if (err instanceof Error && err.name === "AbortError") {
    return err;
  }

  // Other errors — re-throw as-is (will be caught by App.ts catch-all as 500), with the system code
  // that says why (a TLS certificate code under "fetch failed").
  if (err instanceof Error) {
    if (systemCode != null && !message.includes(systemCode)) err.message = `${message} (${systemCode})`;
    return err;
  }
  return new Error(message);
}
