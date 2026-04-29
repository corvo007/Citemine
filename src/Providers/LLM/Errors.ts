import { AuthError, RateLimitError, ProviderError, ServiceUnavailableError, BadRequestError } from "@/Lib/ApiError";

/**
 * Map an LLM SDK error or HTTP status error to a structured ApiError.
 * All three SDKs (OpenAI, Anthropic, Gemini) attach `status` to their error objects.
 */
export function wrapLlmError(err: unknown, provider: string): Error {
  if (!(err instanceof Error)) return new ProviderError(String(err), provider);

  const status =
    "status" in err && typeof (err as { status: unknown }).status === "number"
      ? (err as { status: number }).status
      : undefined;
  if (status !== undefined) {
    if (status === 401 || status === 403) return new AuthError(err.message, provider);
    if (status === 429) return new RateLimitError(err.message, provider);
    if (status === 400 || status === 422) return new BadRequestError(err.message, { provider });
    if (status >= 500) return new ServiceUnavailableError(err.message, provider);
    return new ProviderError(err.message, provider, status >= 500);
  }

  if (err.message.includes("ECONNREFUSED") || err.message.includes("ENOTFOUND")) {
    return new ServiceUnavailableError(`${provider}: service unreachable`, provider, { originalError: err.message });
  }

  if ("code" in err && typeof (err as { code: unknown }).code === "string") return err;

  return new ProviderError(err.message, provider);
}
