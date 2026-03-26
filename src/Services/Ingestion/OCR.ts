import type { ContentRegion } from "@/Types/Retrieval";
import type { OcrProviderConfig } from "@/Types/Settings";
import { getSettings } from "@/Services/Settings";
import { getOcrProvider } from "@/Lib/ProviderRegistry";
import { ServiceUnavailableError } from "@/Lib/ApiError";

/**
 * Parse a PDF using configured providers.
 *
 * Priority:
 *   1. local_docling (ONNX, no network, ~0.5s/page) — default for born-digital PDFs
 *   2. Remote OCR (PaddleOCR/MinerU/GLM) — fallback for scanned PDFs or if local fails
 *
 * When local_docling detects a scanned PDF (avg < 100 chars/page), it throws and
 * the function falls through to remote OCR providers.
 */
export async function parsePdf(
  pdfPath: string,
  onDegradation?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<ContentRegion[]> {
  const { ocr } = getSettings();
  const active = ocr.providers.filter((p) => p.enabled);

  if (active.length === 0) {
    throw new ServiceUnavailableError("No enabled OCR providers — enable at least one via settings API", "ocr");
  }

  // Try local_docling first (if enabled)
  const localProvider = active.find((p) => p.provider === "local_docling");
  if (localProvider != null) {
    try {
      if (signal?.aborted) throw new Error("OCR aborted");
      return await callProvider(localProvider, pdfPath);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[OCR] local_docling failed, falling back to remote: ${msg}`);
      onDegradation?.(`Local extraction failed (${msg.slice(0, 80)}), using remote OCR`);
    }
  }

  // Remote providers
  const remoteActive = active.filter((p) => p.provider !== "local_docling");
  if (remoteActive.length === 0) {
    throw new ServiceUnavailableError("Local extraction failed and no remote OCR providers enabled", "ocr");
  }

  if (ocr.ocrMode === "race" && remoteActive.length >= 2) {
    return race(remoteActive, pdfPath, onDegradation, signal);
  }
  return fallback(remoteActive, pdfPath, onDegradation, signal);
}

/** Race mode: run all providers concurrently, first success wins. */
async function race(
  active: OcrProviderConfig[],
  pdfPath: string,
  onDegradation?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<ContentRegion[]> {
  if (signal?.aborted) throw new Error("OCR aborted");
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
      throw new ServiceUnavailableError(`All OCR providers failed:\n${messages.join("\n")}`, "ocr");
    }
    throw err;
  }
}

/** Fallback mode: try providers in order until one succeeds. */
async function fallback(
  active: OcrProviderConfig[],
  pdfPath: string,
  onDegradation?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<ContentRegion[]> {
  let lastError: Error | null = null;

  for (const [i, config] of active.entries()) {
    if (signal?.aborted) throw new Error("OCR aborted");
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
  return getOcrProvider(config.provider)(config, pdfPath);
}

/** 400 = bad format — won't succeed on any provider */
function isPermanentFailure(err: Error): boolean {
  return err.message.includes("failed: 400");
}
