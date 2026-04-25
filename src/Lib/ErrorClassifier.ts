/**
 * Categorize acquisition / network errors into stable buckets for provenance analysis.
 * Used by AcquisitionPipeline + DownloadDispatch + PdfSourceDispatch + FullTextExtractor.
 *
 * Categories are *coarse on purpose* — keep the list short so analysis tables stay readable.
 * `unknown` is acceptable: tracks "cases we haven't named yet" for later refinement.
 */

export type ErrorCategory =
  | "abort" // user cancelled / signal aborted
  | "timeout" // request exceeded timeout
  | "404" // not found
  | "paywall" // 403 forbidden / login required (publisher gate)
  | "auth_required" // 401 missing/invalid credentials
  | "rate_limit" // 429 too many requests
  | "server_error" // 5xx from upstream
  | "captcha" // anti-bot challenge (CF / DataDome)
  | "no_pdf_url" // no PDF URL could be resolved (paper has none)
  | "network" // DNS / TCP / TLS error
  | "parse_error" // got response but couldn't parse / extract
  | "unknown";

interface ResponseLike {
  status?: number;
  statusText?: string;
}

/**
 * Classify an error from an acquisition step.
 * `response` is optional — when present, status code takes precedence over message inspection.
 */
export function classifyError(err: unknown, response?: ResponseLike): ErrorCategory {
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
    if (err.name === "TimeoutError") return "timeout";
    return "abort";
  }
  if (response?.status != null) {
    const s = response.status;
    if (s === 404) return "404";
    if (s === 403) return "paywall";
    if (s === 401) return "auth_required";
    if (s === 429) return "rate_limit";
    if (s >= 500) return "server_error";
  }
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  if (msg.includes("timeout") || msg.includes("timed out") || msg.includes("etimedout")) return "timeout";
  if (msg.includes("captcha") || msg.includes("cloudflare") || msg.includes("datadome")) return "captcha";
  if (msg.includes("no pdf url") || msg.includes("pdf url not found") || msg.includes("no_pdf_url"))
    return "no_pdf_url";
  if (
    msg.includes("enotfound") ||
    msg.includes("econnrefused") ||
    msg.includes("econnreset") ||
    msg.includes("certificate")
  )
    return "network";
  if (msg.includes("paywall") || msg.includes("login required")) return "paywall";
  if (msg.includes("rate limit")) return "rate_limit";
  if (msg.includes("404") || msg.includes("not found")) return "404";
  if (msg.includes("403") || msg.includes("forbidden")) return "paywall";
  if (msg.includes("parse") || msg.includes("invalid json") || msg.includes("malformed")) return "parse_error";
  return "unknown";
}

/** Truncate raw error detail to a manageable length for trace attrs / DB storage. */
export function shortErrorDetail(err: unknown, maxLen = 120): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.length > maxLen ? `${raw.slice(0, maxLen - 1)}…` : raw;
}
