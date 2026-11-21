import type { DownloadProviderConfig } from "@/Types/ProviderSettings";
import type { DownloadMeta } from "@/Providers/Download/Types";
import { validateDownloadUrl } from "@/Lib/Acquisition/UrlValidation";
import { getDownloadProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import { safeAwait, type Result } from "@/Lib/Result";
import { ServiceUnavailableError } from "@/Lib/Errors/ApiError";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { classifyError, shortErrorDetail } from "@/Lib/Errors/ErrorClassifier";
import { log } from "@/Lib/Logger";

export interface DownloadAttempt {
  provider: string;
  success: boolean;
  error?: string;
  category?: string;
  durationMs: number;
}

export interface DownloadResult {
  provider: string;
  attempts: DownloadAttempt[];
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
  traceOpts?: { tracer?: Tracer; pid?: number; tid?: number },
): Promise<DownloadResult> {
  validateDownloadUrl(url);
  const active = providers.filter((p) => p.enabled);

  if (active.length === 0) {
    throw new ServiceUnavailableError("No enabled download providers", "download");
  }

  const errors: Error[] = [];
  const attempts: DownloadAttempt[] = [];

  for (const config of active) {
    if (signal?.aborted === true) {
      const err = new Error("Download aborted");
      err.name = "AbortError";
      throw err;
    }

    const sp = traceOpts?.tracer?.startSpan(`dl:${config.provider}`, {
      kind: "tool",
      pid: traceOpts.pid,
      tid: traceOpts.tid,
      attrs: { url: url.slice(0, 80) },
    });
    const t0 = Date.now();
    let result: Result<DownloadMeta | void>;
    try {
      result = await safeAwait(getDownloadProvider(config.provider)(url, savePath, config.timeoutMs, signal));

      if (result.ok) {
        sp?.setAttr("success", true);
        const meta = result.data;
        if (meta != null) {
          if (meta.httpStatus != null) sp?.setAttr("http.status_code", meta.httpStatus);
          if (meta.bodySize != null) sp?.setAttr("http.response.body_size", meta.bodySize);
        }
        if (errors.length > 0) {
          log.info({ module: "Download" }, `Fallback to ${config.provider} succeeded for ${url}`);
        }
        attempts.push({ provider: config.provider, success: true, durationMs: Date.now() - t0 });
        return { provider: config.provider, attempts };
      }

      const cat = classifyError(result.error);
      sp?.setStatus("error");
      sp?.setAttr("error", shortErrorDetail(result.error));
      sp?.setAttr("error.type", result.error.constructor.name);
      sp?.setAttr("error.category", cat);
      attempts.push({
        provider: config.provider,
        success: false,
        error: shortErrorDetail(result.error, 100),
        category: cat,
        durationMs: Date.now() - t0,
      });
    } catch (err) {
      sp?.setStatus("error");
      sp?.setAttr("error.category", classifyError(err));
      throw err;
    } finally {
      sp?.end();
    }

    // 404 = permanent failure — content doesn't exist on any mirror
    if (isPermanentFailure(result.error)) throw result.error;

    errors.push(result.error);
    log.warn({ module: "Download" }, `${config.provider} failed, trying next: ${result.error.message}`);
  }

  throw errors[errors.length - 1] ?? new Error("[Download] No enabled providers");
}

/** Only 404 is truly permanent — the content doesn't exist on any mirror.
 * "not a PDF" from fetch is often a login/captcha page that browser can handle. */
function isPermanentFailure(err: Error): boolean {
  return err.message.includes(": 404");
}
