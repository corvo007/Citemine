import { RateLimitError } from "@/Lib/Errors/ApiError";

/**
 * An unsuccessful HTTP response as an error named `${label}: ${status}` — retry, the error classifier
 * and permanent-failure checks read the status from that text. The body stays in `cause` for the logs
 * instead of the message, which reaches the run's progress lines: a service's JSON error page there
 * read as a crash. A 429 is a RateLimitError (retryable, classified as a rate limit).
 */
export async function responseError(
  label: string,
  response: { status: number; text(): Promise<string> },
): Promise<Error> {
  const cause = { status: response.status, body: await response.text() };
  if (response.status === 429) return new RateLimitError(`${label}: 429 rate limited`, label, cause);
  return new Error(`${label}: ${response.status}`, { cause });
}
