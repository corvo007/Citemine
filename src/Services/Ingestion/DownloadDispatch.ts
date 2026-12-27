import type { DownloadProviderConfig } from "@/Types/ProviderSettings";
import { validateDownloadUrl } from "@/Lib/Acquisition/UrlValidation";
import { findDownloadProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import { fail, safeAwait } from "@/Lib/Result";
import { ProviderError, ServiceUnavailableError } from "@/Lib/Errors/ApiError";
import { attemptProvider, type ProviderAttempt, type TraceOpts } from "@/Lib/Pipeline/ProviderAttempt";
import { log } from "@/Lib/Logger";

export interface DownloadResult {
  provider: string;
  attempts: ProviderAttempt[];
}

/**
 * Download a PDF using configured providers, trying each in order until one succeeds.
 * Permanent failures (404) short-circuit immediately.
 */
export async function downloadPdf(
  url: string,
  savePath: string,
  providers: DownloadProviderConfig[],
  signal?: AbortSignal,
  traceOpts?: TraceOpts,
): Promise<DownloadResult> {
  validateDownloadUrl(url);
  const active = providers.filter((p) => {
    if (!p.enabled) return false;
    if (findDownloadProvider(p.provider) == null) {
      traceOpts?.tracer?.event("provider_skip", {
        pid: traceOpts.pid,
        tid: traceOpts.tid,
        attrs: { provider: p.provider, reason: "plugin_unloaded" },
      });
      log.warn({ module: "Download" }, `Skipping unloaded download provider "${p.provider}"`);
      return false;
    }
    return true;
  });

  if (active.length === 0) {
    throw new ServiceUnavailableError("No enabled download providers", "download");
  }

  const errors: Error[] = [];
  const attempts: ProviderAttempt[] = [];

  for (const config of active) {
    if (signal?.aborted === true) {
      const err = new Error("Download aborted");
      err.name = "AbortError";
      throw err;
    }

    const result = await attemptProvider(
      {
        provider: config.provider,
        stage: "download",
        span: `dl:${config.provider}`,
        module: "Download",
        traceOpts,
        attrs: { url: url.slice(0, 80) },
        attempts,
      },
      async (span) => {
        const fn = findDownloadProvider(config.provider);
        if (fn == null) {
          return fail(new ProviderError(`Download provider "${config.provider}" was unloaded`, config.provider, false));
        }
        const downloaded = await safeAwait(fn(config, url, savePath, config.timeoutMs, signal));
        if (downloaded.ok && downloaded.data != null) {
          if (downloaded.data.httpStatus != null) span?.setAttr("http.status_code", downloaded.data.httpStatus);
          if (downloaded.data.bodySize != null) span?.setAttr("http.response.body_size", downloaded.data.bodySize);
        }
        return downloaded;
      },
    );
    if (result.ok) {
      if (errors.length > 0) log.info({ module: "Download" }, `Fallback to ${config.provider} succeeded for ${url}`);
      return { provider: config.provider, attempts };
    }
    if (result.error.name === "AbortError") throw result.error;

    // 404 = permanent failure — content doesn't exist on any mirror
    if (isPermanentFailure(result.error)) throw result.error;
    errors.push(result.error);
  }

  throw errors[errors.length - 1] ?? new Error("[Download] No enabled providers");
}

/** Only 404 is truly permanent — the content doesn't exist on any mirror.
 * "not a PDF" from fetch is often a login/captcha page that browser can handle. */
function isPermanentFailure(err: Error): boolean {
  return err.message.includes(": 404");
}
