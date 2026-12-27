import { errorText, systemErrorCode } from "@/Lib/Errors/ErrorContext";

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
  | "no_text_layer" // PDF has no extractable text layer / unmapped glyphs
  | "native_error" // @citemine/docext addon, ONNX Runtime, CoreML/DirectML, or worker crash
  | "network" // DNS / TCP / TLS error
  | "parse_error" // got response but couldn't parse / extract
  | "unknown";

interface ResponseLike {
  status?: number;
  statusText?: string;
}

const SYS_TIMEOUT_CODE = /^(?:ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT)$/i;
const SYS_NETWORK_CODE =
  /^(?:ECONNREFUSED|ENOTFOUND|ECONNRESET|ECONNABORTED|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_SOCKET|UND_ERR_CONNECT|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|CERT_HAS_EXPIRED|ERR_TLS_CERT_ALTNAME_INVALID)$/i;

function collectErrorMessages(err: unknown): string {
  if (!(err instanceof Error)) return errorText(err);
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current instanceof Error && depth < 6; depth++, current = current.cause) {
    const text = errorText(current);
    if (text.length > 0) parts.push(text);
    if (current instanceof AggregateError) {
      for (const inner of current.errors) {
        const innerText = errorText(inner);
        if (innerText.length > 0) parts.push(innerText);
      }
    }
  }
  return parts.join(" ").toLowerCase();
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
  const sysCode = err instanceof Error ? systemErrorCode(err) : null;
  if (sysCode != null) {
    if (SYS_TIMEOUT_CODE.test(sysCode)) return "timeout";
    if (SYS_NETWORK_CODE.test(sysCode)) return "network";
  }
  const msg = collectErrorMessages(err);
  if (msg.includes("timeout") || msg.includes("timed out") || msg.includes("etimedout")) return "timeout";
  if (msg.includes("captcha") || msg.includes("cloudflare") || msg.includes("datadome")) return "captcha";
  if (msg.includes("no pdf url") || msg.includes("pdf url not found") || msg.includes("no_pdf_url"))
    return "no_pdf_url";
  if (
    msg.includes("enotfound") ||
    msg.includes("econnrefused") ||
    msg.includes("econnreset") ||
    msg.includes("certificate") ||
    msg.includes("fetch failed") ||
    msg.includes("bad port") ||
    msg.includes("connection refused") ||
    msg.includes("connection reset") ||
    msg.includes("connection error") ||
    msg.includes("socket hang up") ||
    msg.includes("other side closed") ||
    msg.includes("tcp connect") ||
    msg.includes("dns error") ||
    msg.includes("network error")
  )
    return "network";
  if (msg.includes("paywall") || msg.includes("login required")) return "paywall";
  if (msg.includes("rate limit")) return "rate_limit";
  if (msg.includes("404") || msg.includes("not found")) return "404";
  if (msg.includes("403") || msg.includes("forbidden")) return "paywall";
  if (msg.includes("no usable text layer") || msg.includes("unmapped glyphs")) return "no_text_layer";
  if (
    msg.includes("@citemine/docext") ||
    msg.includes("onnx") ||
    msg.includes("coreml") ||
    msg.includes("directml") ||
    msg.includes("native initialization") ||
    msg.includes("extraction thread exited") ||
    msg.includes("discourse thread") ||
    msg.includes("err_dlopen_failed") ||
    msg.includes("dlopen") ||
    msg.includes("libonnxruntime") ||
    msg.includes("unreadable message")
  )
    return "native_error";
  if (
    msg.includes("parse") ||
    msg.includes("invalid json") ||
    msg.includes("malformed") ||
    msg.includes("mupdf") ||
    msg.includes("not a pdf") ||
    msg.includes("unreadable pdf")
  )
    return "parse_error";
  return "unknown";
}

/** Truncate raw error detail to a manageable length for trace attrs / DB storage. */
export function shortErrorDetail(err: unknown, maxLen = 120): string {
  const raw = err instanceof Error ? err.message : errorText(err);
  return raw.length > maxLen ? `${raw.slice(0, maxLen - 1)}…` : raw;
}
