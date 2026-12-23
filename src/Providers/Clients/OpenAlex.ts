import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { RateLimitError } from "@/Lib/Errors/ApiError";
import { parseRetryAfter } from "@/Lib/Concurrency/Retry";
import { Semaphore } from "@/Lib/Concurrency/Semaphore";
import { log } from "@/Lib/Logger";

/** A wait longer than this pauses that OpenAlex gate instead of being retried. */
const PAUSE_THRESHOLD_MS = 5 * 60_000;

interface OpenAlexGate {
  permits: Semaphore;
  minSpacingMs: number;
  nextStartAt: number;
  cooldownUntil: number;
  pausedUntil: number;
  /** For the keyed gate: the API key that triggered pausedUntil (switching keys clears the pause). */
  pausedForKey: string | null;
}

// API-key quota is 30 req/s; polite keyless pool is 10 req/s.
// Process-wide pacing prevents parallel DR agents from bursting past the per-second limit.
// Each gate carries its own pausedUntil so keyless exhaustion never blocks a newly configured key.
const keyedGate: OpenAlexGate = {
  permits: new Semaphore(10),
  minSpacingMs: 45,
  nextStartAt: 0,
  cooldownUntil: 0,
  pausedUntil: 0,
  pausedForKey: null,
};
const keylessGate: OpenAlexGate = {
  permits: new Semaphore(4),
  minSpacingMs: 120,
  nextStartAt: 0,
  cooldownUntil: 0,
  pausedUntil: 0,
  pausedForKey: null,
};

/** Reset pause and cooldown state for both gates (e.g. after updating credentials or in tests). */
export function resetOpenAlexPause(): void {
  for (const gate of [keyedGate, keylessGate]) {
    gate.pausedUntil = 0;
    gate.pausedForKey = null;
    gate.cooldownUntil = 0;
  }
}

function assertGateNotPaused(gate: OpenAlexGate, apiKey: string): void {
  if (apiKey.length > 0 && gate.pausedUntil > 0 && gate.pausedForKey !== apiKey) {
    gate.pausedUntil = 0;
    gate.pausedForKey = null;
    gate.cooldownUntil = 0;
  }
  if (Date.now() < gate.pausedUntil) {
    throw new RateLimitError(
      `OpenAlex paused until ${new Date(gate.pausedUntil).toISOString()}`,
      "openalex",
      { retryAfterMs: gate.pausedUntil - Date.now() },
      false,
    );
  }
}

async function acquireOpenAlexSlot(gate: OpenAlexGate, signal?: AbortSignal): Promise<() => void> {
  await gate.permits.acquire(signal);
  try {
    const now = Date.now();
    const startAt = Math.max(now, gate.nextStartAt, gate.cooldownUntil);
    gate.nextStartAt = startAt + gate.minSpacingMs;
    const waitMs = startAt - now;
    if (waitMs > 0) {
      await sleep(waitMs, undefined, { signal });
    }
    return () => gate.permits.release();
  } catch (err) {
    gate.permits.release();
    throw err;
  }
}

const rateLimitBodySchema = z.object({ retryAfter: z.number().nonnegative().optional() });

function retryAfterMs(body: string, header: string | null): number | null {
  try {
    const parsed = rateLimitBodySchema.safeParse(JSON.parse(body));
    if (parsed.success && parsed.data.retryAfter != null) return parsed.data.retryAfter * 1000;
  } catch {
    // Not JSON; fall back to the Retry-After header.
  }
  return parseRetryAfter(header);
}

/**
 * One OpenAlex request, with the user's key when configured. Keyless requests share a daily per-IP
 * budget; once it is spent OpenAlex answers 429 with a retryAfter of many hours, and every further
 * request is refused without a network call until the budget resets.
 */
export async function openAlexFetch(
  url: string,
  options: { apiKey?: string; timeoutMs: number; signal?: AbortSignal },
): ReturnType<typeof http.fetch> {
  const apiKey = options.apiKey?.trim() ?? "";
  const gate = apiKey.length > 0 ? keyedGate : keylessGate;
  assertGateNotPaused(gate, apiKey);
  const release = await acquireOpenAlexSlot(gate, options.signal);
  let response: Awaited<ReturnType<typeof http.fetch>>;
  try {
    assertGateNotPaused(gate, apiKey);
    response = await http.fetch(url, {
      timeout: options.timeoutMs,
      signal: options.signal,
      ...(apiKey.length > 0 ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}),
    });
  } finally {
    release();
  }
  if (response.status !== 429) return response;

  const body = await response.text();
  const waitMs = retryAfterMs(body, response.headers.get("retry-after"));
  if (waitMs != null && waitMs > PAUSE_THRESHOLD_MS) {
    gate.pausedUntil = Date.now() + waitMs;
    gate.pausedForKey = apiKey.length > 0 ? apiKey : null;
    log.warn(
      { module: "OpenAlex" },
      `OpenAlex budget exhausted${apiKey.length > 0 ? "" : " (no API key configured)"}; paused until ${new Date(gate.pausedUntil).toISOString()}`,
    );
  } else {
    gate.cooldownUntil = Math.max(gate.cooldownUntil, Date.now() + (waitMs ?? 1000));
  }
  throw new RateLimitError(
    `OpenAlex API error: 429 ${body.slice(0, 200)}`,
    "openalex",
    { ...(waitMs != null ? { retryAfterMs: waitMs } : {}) },
    waitMs == null || waitMs <= PAUSE_THRESHOLD_MS,
  );
}
