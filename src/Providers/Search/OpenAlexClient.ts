import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { RateLimitError } from "@/Lib/Errors/ApiError";
import { parseRetryAfter } from "@/Lib/Concurrency/Retry";
import { log } from "@/Lib/Logger";

/** A wait longer than this pauses OpenAlex for the process instead of being retried. */
const PAUSE_THRESHOLD_MS = 5 * 60_000;
let pausedUntil = 0;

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
  if (Date.now() < pausedUntil) {
    throw new RateLimitError(
      `OpenAlex paused until ${new Date(pausedUntil).toISOString()}`,
      "openalex",
      { retryAfterMs: pausedUntil - Date.now() },
      false,
    );
  }
  const apiKey = options.apiKey?.trim() ?? "";
  const response = await http.fetch(url, {
    timeout: options.timeoutMs,
    signal: options.signal,
    ...(apiKey.length > 0 ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}),
  });
  if (response.status !== 429) return response;

  const body = await response.text();
  const waitMs = retryAfterMs(body, response.headers.get("retry-after"));
  if (waitMs != null && waitMs > PAUSE_THRESHOLD_MS) {
    pausedUntil = Date.now() + waitMs;
    log.warn(
      { module: "OpenAlex" },
      `OpenAlex budget exhausted${apiKey.length > 0 ? "" : " (no API key configured)"}; paused until ${new Date(pausedUntil).toISOString()}`,
    );
  }
  throw new RateLimitError(
    `OpenAlex API error: 429 ${body.slice(0, 200)}`,
    "openalex",
    { ...(waitMs != null ? { retryAfterMs: waitMs } : {}) },
    waitMs == null || waitMs <= PAUSE_THRESHOLD_MS,
  );
}
