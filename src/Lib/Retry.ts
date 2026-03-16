/** Retry with exponential backoff */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: {
    attempts?: number;
    baseDelayMs?: number;
    label?: string;
    shouldRetry?: (err: Error) => boolean;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const { attempts = 3, baseDelayMs = 500, label = "operation", shouldRetry, signal } = options;

  for (let i = 0; i < attempts; i++) {
    if (signal != null && signal.aborted) throw new Error(`${label} aborted`);
    try {
      return await fn();
    } catch (err) {
      const isLast = i === attempts - 1;
      const error = err instanceof Error ? err : new Error(String(err));

      if (isLast || (shouldRetry !== undefined && !shouldRetry(error))) throw err;
      if (signal != null && signal.aborted) throw new Error(`${label} aborted`);

      const delay = baseDelayMs * 2 ** i + Math.random() * baseDelayMs;
      console.warn(
        `[Retry] ${label} failed (attempt ${i + 1}/${attempts}), retrying in ${delay.toFixed(0)}ms: ${error.message}`,
      );
      await abortableSleep(delay, signal);
    }
  }

  throw new Error("unreachable");
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal != null && signal.aborted) return Promise.reject(new Error("aborted"));
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
