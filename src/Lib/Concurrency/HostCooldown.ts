import { isApiError } from "@/Lib/Errors/ApiError";
import { abortableSleep } from "@/Lib/Concurrency/Retry";

/**
 * Shared per-origin cooldown when an embedding or reranker endpoint returns 429 RATE_LIMITED,
 * preventing queued batches across concurrent pipelines from immediately piling onto the same host.
 */
const cooldownUntil = new Map<string, number>();

function normalizeOrigin(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return baseUrl.trim().replace(/\/+$/, "");
  }
}

/** Pause briefly if another request to the same host recently hit a rate limit. */
export async function waitHostCooldown(baseUrl: string, signal?: AbortSignal): Promise<void> {
  const origin = normalizeOrigin(baseUrl);
  const until = cooldownUntil.get(origin);
  if (until == null) return;
  const remaining = until - Date.now();
  if (remaining <= 0) {
    cooldownUntil.delete(origin);
    return;
  }
  await abortableSleep(remaining + Math.random() * 500, signal);
}

/** Record a short shared cooldown on the host when a request fails with `RATE_LIMITED`. */
export function triggerHostCooldown(baseUrl: string, error: unknown, defaultMs = 5_000): void {
  if (!isApiError(error) || error.code !== "RATE_LIMITED") return;
  const rawWait = error.details?.["retryAfterMs"];
  const waitMs = Math.min(
    60_000,
    Math.max(0, typeof rawWait === "number" && Number.isFinite(rawWait) ? rawWait : defaultMs),
  );
  const origin = normalizeOrigin(baseUrl);
  const until = Date.now() + waitMs;
  const prev = cooldownUntil.get(origin) ?? 0;
  if (until > prev) cooldownUntil.set(origin, until);
}

/** Reset shared host cooldown state (primarily for tests). */
export function clearHostCooldowns(): void {
  cooldownUntil.clear();
}
