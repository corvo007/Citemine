import type { DownloadProviderConfig } from "@/Types/Settings";
import { validateDownloadUrl } from "@/Lib/UrlValidation";

/**
 * Download a PDF using configured providers, trying each in order until one succeeds.
 * Same fallback chain pattern as OCR providers.
 */
export async function downloadPdf(url: string, savePath: string, providers: DownloadProviderConfig[]): Promise<void> {
  validateDownloadUrl(url);
  const active = providers.filter((p) => p.enabled);

  if (active.length === 0) {
    throw new Error("[Download] No enabled download providers");
  }

  let lastError: Error | null = null;

  for (const [i, config] of active.entries()) {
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
  switch (config.provider) {
    case "fetch": {
      const { downloadWithFetch } = await import("@/Providers/Download/FetchDownload");
      return downloadWithFetch(url, savePath, config.timeoutMs);
    }
    case "browser": {
      const { downloadWithBrowser } = await import("@/Providers/Download/BrowserDownload");
      return downloadWithBrowser(url, savePath, config.timeoutMs);
    }
    default: {
      const _exhaustive: never = config;
      throw new Error(`Unknown provider: ${String(_exhaustive)}`);
    }
  }
}

/** 404 = not found anywhere; not-a-PDF = content won't change across providers */
function isPermanentFailure(err: Error): boolean {
  return err.message.includes(": 404") || err.message.includes("is not a PDF");
}
