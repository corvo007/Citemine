/** Retry with exponential backoff */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: {
    attempts?: number;
    baseDelayMs?: number;
    label?: string;
    shouldRetry?: (err: Error) => boolean;
  } = {},
): Promise<T> {
  const { attempts = 3, baseDelayMs = 500, label = "operation", shouldRetry } = options;

  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      const isLast = i === attempts - 1;
      const error = err instanceof Error ? err : new Error(String(err));

      if (isLast || (shouldRetry !== undefined && !shouldRetry(error))) throw err;

      const delay = baseDelayMs * 2 ** i + Math.random() * baseDelayMs;
      console.warn(
        `[Retry] ${label} failed (attempt ${i + 1}/${attempts}), retrying in ${delay.toFixed(0)}ms: ${error.message}`,
      );
      await sleep(delay);
    }
  }

  throw new Error("unreachable");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
