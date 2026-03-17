import type { ContentRegion } from "@/Types/Retrieval";
import type { OcrProviderConfig } from "@/Types/Settings";
import { getSettings } from "@/Services/Settings";

/**
 * Parse a PDF using configured OCR providers.
 * Mode "fallback": tries each in order until one succeeds.
 * Mode "race": runs all concurrently, first success wins.
 *
 * Both PaddleOCR and MinerU produce full multimodal output (text + table + image + chart),
 * so no cross-provider merge/supplement is needed.
 */
export async function parsePdf(pdfPath: string, onDegradation?: (msg: string) => void): Promise<ContentRegion[]> {
  const { ocr } = getSettings();
  const active = ocr.providers.filter((p) => p.enabled);

  if (active.length === 0) {
    throw new Error("[OCR] No enabled providers — enable at least one via settings API");
  }

  if (ocr.ocrMode === "race" && active.length >= 2) {
    return race(active, pdfPath, onDegradation);
  }
  return fallback(active, pdfPath, onDegradation);
}

/** Race mode: run all providers concurrently, first success wins. */
async function race(
  active: OcrProviderConfig[],
  pdfPath: string,
  onDegradation?: (msg: string) => void,
): Promise<ContentRegion[]> {
  const promises = active.map(async (config) => {
    const regions = await callProvider(config, pdfPath);
    return { regions, provider: config.provider };
  });

  try {
    const winner = await Promise.any(promises);
    console.log(`[OCR] Race winner: ${winner.provider} for ${pdfPath}`);
    return winner.regions;
  } catch (err) {
    // All providers failed — AggregateError
    if (err instanceof AggregateError) {
      const messages = err.errors.map((e: unknown) => (e instanceof Error ? e.message : String(e)));
      onDegradation?.(`OCR: all providers failed in race mode`);
      throw new Error(`[OCR] All providers failed:\n${messages.join("\n")}`);
    }
    throw err;
  }
}

/** Fallback mode: try providers in order until one succeeds. */
async function fallback(
  active: OcrProviderConfig[],
  pdfPath: string,
  onDegradation?: (msg: string) => void,
): Promise<ContentRegion[]> {
  let lastError: Error | null = null;

  for (const [i, config] of active.entries()) {
    try {
      const regions = await callProvider(config, pdfPath);
      if (i > 0) {
        console.log(`[OCR] Fallback to ${config.provider} succeeded for ${pdfPath}`);
        onDegradation?.(`OCR fallback: primary provider failed, using ${config.provider}`);
      }
      return regions;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const isLast = i === active.length - 1;

      if (isLast) throw lastError;
      if (isPermanentFailure(lastError)) throw lastError;

      console.warn(`[OCR] ${config.provider} failed, trying next provider: ${lastError.message}`);
      onDegradation?.(`OCR: ${config.provider} failed, trying next provider`);
    }
  }

  throw lastError ?? new Error("[OCR] No enabled providers");
}

/** Dispatch to the appropriate provider implementation */
async function callProvider(config: OcrProviderConfig, pdfPath: string): Promise<ContentRegion[]> {
  switch (config.provider) {
    case "paddleocr": {
      const { parsePdfWithPaddleOcr } = await import("@/Providers/OCR/PaddleOCR");
      return parsePdfWithPaddleOcr(config.serviceUrl, config.token, pdfPath);
    }
    case "mineru": {
      const { parsePdfWithMineru } = await import("@/Providers/OCR/Mineru");
      return parsePdfWithMineru(pdfPath, config.token, config.modelVersion, config.apiUrl);
    }
    default: {
      const _exhaustive: never = config;
      throw new Error(`Unknown provider: ${String(_exhaustive)}`);
    }
  }
}

/** 400 = bad format — won't succeed on any provider */
function isPermanentFailure(err: Error): boolean {
  return err.message.includes("failed: 400");
}
