import type { DownloadProviderConfig } from "@/Types/Settings";
import { validateDownloadUrl } from "@/Lib/UrlValidation";
import { getDownloadProvider } from "@/Lib/ProviderRegistry";

/**
 * Download a PDF using configured providers, trying each in order until one succeeds.
 * Same fallback chain pattern as OCR providers.
 */
export async function downloadPdf(
  url: string,
  savePath: string,
  providers: DownloadProviderConfig[],
  signal?: AbortSignal,
): Promise<void> {
  validateDownloadUrl(url);
  const active = providers.filter((p) => p.enabled);

  if (active.length === 0) {
    throw new Error("[Download] No enabled download providers");
  }

  let lastError: Error | null = null;

  for (const [i, config] of active.entries()) {
    if (signal != null && signal.aborted) throw new Error("Download aborted");
    try {
      await callDownloadProvider(config, url, savePath);
      if (i > 0) {
        console.log(`[Download] Fallback to ${config.provider} succeeded for ${url}`);
      }
      return;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const isLast = i === active.length - 1;

      if (isLast) throw lastError;
      if (isPermanentFailure(lastError)) throw lastError;

      console.warn(`[Download] ${config.provider} failed, trying next provider: ${lastError.message}`);
    }
  }

  throw lastError ?? new Error("[Download] No enabled providers");
}

/** Dispatch to the appropriate download provider */
async function callDownloadProvider(config: DownloadProviderConfig, url: string, savePath: string): Promise<void> {
  return getDownloadProvider(config.provider)(url, savePath, config.timeoutMs);
}

/** Only 404 is truly permanent — the content doesn't exist on any mirror.
 * "not a PDF" from fetch is often a login/captcha page that browser can handle. */
function isPermanentFailure(err: Error): boolean {
  return err.message.includes(": 404");
}
