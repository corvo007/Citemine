import type { OcrRegion } from "@/Types/Retrieval";
import type { OcrProviderConfig } from "@/Types/Settings";
import { getSettings } from "@/Services/Settings";

/**
 * Parse a PDF using configured OCR providers.
 * Mode "fallback" (default): tries each in order until one succeeds.
 * Mode "race": runs all concurrently, first success wins.
 */
export async function parsePdf(pdfPath: string, onDegradation?: (msg: string) => void): Promise<OcrRegion[]> {
  const { ocr } = getSettings();
  const active = ocr.providers.filter((p) => p.enabled);

  if (active.length === 0) {
    throw new Error("[OCR] No enabled providers — enable at least one via settings API");
  }

  if (ocr.ocrMode === "race" && active.length >= 2) {
    return raceProviders(active, pdfPath, onDegradation);
  }
  return fallbackProviders(active, pdfPath, onDegradation);
}

/** Race mode: run all providers concurrently, first success wins */
async function raceProviders(
  active: OcrProviderConfig[],
  pdfPath: string,
  onDegradation?: (msg: string) => void,
): Promise<OcrRegion[]> {
  const result = await Promise.any(
    active.map(async (config, i) => {
      const regions = await callProvider(config, pdfPath);
      return { regions, provider: config.provider, index: i };
    }),
  );

  if (result.index > 0) {
    console.log(`[OCR] Race: ${result.provider} responded first (not primary) for ${pdfPath}`);
    onDegradation?.(`OCR race: ${result.provider} responded first (not primary)`);
  }
  return result.regions;
}

/** Fallback mode: try each provider in order until one succeeds */
async function fallbackProviders(
  active: OcrProviderConfig[],
  pdfPath: string,
  onDegradation?: (msg: string) => void,
): Promise<OcrRegion[]> {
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
async function callProvider(config: OcrProviderConfig, pdfPath: string): Promise<OcrRegion[]> {
  switch (config.provider) {
    case "paddleocr": {
      const { parsePdfWithPaddleOcr } = await import("@/Providers/OCR/PaddleOCR");
      return parsePdfWithPaddleOcr(config.serviceUrl, config.token, pdfPath);
    }
    case "mineru": {
      const { parsePdfWithMineru } = await import("@/Providers/OCR/Mineru");
      return parsePdfWithMineru(pdfPath, config.token, config.modelVersion);
    }
  }
}

/** 400 = bad format — won't succeed on any provider */
function isPermanentFailure(err: Error): boolean {
  return err.message.includes("failed: 400");
}
