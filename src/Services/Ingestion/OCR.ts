import type { OcrRegion } from "@/Types/Retrieval";
import type { OcrProviderConfig } from "@/Types/Settings";
import { getSettings } from "@/Services/Settings";

/**
 * Parse a PDF using configured OCR providers.
 * Mode "fallback": tries each in order until one succeeds, then supplements multimodal.
 * Mode "race": first success provides text, PaddleOCR supplements table/image/chart.
 */
export async function parsePdf(pdfPath: string, onDegradation?: (msg: string) => void): Promise<OcrRegion[]> {
  const { ocr } = getSettings();
  const active = ocr.providers.filter((p) => p.enabled);

  if (active.length === 0) {
    throw new Error("[OCR] No enabled providers — enable at least one via settings API");
  }

  if (ocr.ocrMode === "race" && active.length >= 2) {
    return raceWithMerge(active, pdfPath, onDegradation);
  }
  return fallbackWithSupplement(active, pdfPath, onDegradation);
}

/**
 * Race mode with multimodal merge:
 * - First provider to complete provides ALL regions (for speed)
 * - If the winner lacks table/image/chart and PaddleOCR finishes later,
 *   merge PaddleOCR's non-text regions into the result
 */
async function raceWithMerge(
  active: OcrProviderConfig[],
  pdfPath: string,
  onDegradation?: (msg: string) => void,
): Promise<OcrRegion[]> {
  // Launch all providers
  const promises = active.map(async (config, i) => {
    const regions = await callProvider(config, pdfPath);
    return { regions, provider: config.provider, index: i };
  });

  // Wait for first success
  const winner = await Promise.any(promises);
  console.log(`[OCR] Race complete: ${winner.provider} won for ${pdfPath}`);

  const hasMultimodal = winner.regions.some((r) => r.type === "table" || r.type === "image" || r.type === "chart");

  if (hasMultimodal || active.length < 2) {
    // Winner already has rich content, no merge needed
    return winner.regions;
  }

  // Winner lacks multimodal — wait for remaining providers (with timeout) and merge
  const otherPromises = promises.filter((_, i) => i !== winner.index);
  const MERGE_TIMEOUT_MS = 30_000;

  const mergeResult = await Promise.race([
    Promise.allSettled(otherPromises).then((results) =>
      results
        .filter((r): r is PromiseFulfilledResult<typeof winner> => r.status === "fulfilled")
        .flatMap((r) => r.value.regions),
    ),
    sleep(MERGE_TIMEOUT_MS).then(() => null),
  ]);

  if (mergeResult !== null) {
    const supplementRegions = mergeResult.filter((r) => r.type === "table" || r.type === "image" || r.type === "chart");
    if (supplementRegions.length > 0) {
      // Dedup by pageNum + type to avoid duplicate tables/images
      const seen = new Set(winner.regions.map((r) => `${r.pageNum}:${r.type}`));
      const novel = supplementRegions.filter((r) => !seen.has(`${r.pageNum}:${r.type}`));
      if (novel.length > 0) {
        winner.regions.push(...novel);
        console.log(`[OCR] Merged ${novel.length} multimodal regions from other provider(s)`);
      }
    }
  } else {
    console.warn(`[OCR] Merge timeout after ${MERGE_TIMEOUT_MS}ms, proceeding without multimodal supplement`);
    onDegradation?.("OCR: multimodal merge timed out, using text-only result");
  }

  return winner.regions;
}

/**
 * Fallback mode with multimodal supplement:
 * - First provider to succeed is used
 * - If result lacks multimodal and more providers exist,
 *   fire async background call to supplement
 */
async function fallbackWithSupplement(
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

      // Check if we need multimodal supplement
      const hasMultimodal = regions.some((r) => r.type === "table" || r.type === "image" || r.type === "chart");
      if (!hasMultimodal && i < active.length - 1) {
        // Await supplement with timeout — must complete before regions are consumed by projection.
        // Use a separate array to avoid shared-mutable-state: if timeout wins, supplementMultimodal
        // may still be running and pushing into its target array. We copy novel items after resolution.
        const supplementTarget: OcrRegion[] = [];
        const remaining = active.slice(i + 1);
        const SUPPLEMENT_TIMEOUT_MS = 30_000;
        try {
          const timedOut = await Promise.race([
            supplementMultimodal(supplementTarget, remaining, pdfPath, regions).then(() => false),
            sleep(SUPPLEMENT_TIMEOUT_MS).then(() => true),
          ]);
          if (timedOut) {
            console.warn(`[OCR] Multimodal supplement timed out after ${SUPPLEMENT_TIMEOUT_MS}ms`);
            onDegradation?.("OCR: multimodal supplement timed out, proceeding with text-only");
          }
        } catch (err) {
          console.warn(`[OCR] Multimodal supplement failed: ${(err as Error).message}`);
        }
        // Safely copy whatever was collected before timeout/completion
        if (supplementTarget.length > 0) regions.push(...supplementTarget);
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

/** Try providers for multimodal regions and append novel ones to target array */
async function supplementMultimodal(
  target: OcrRegion[],
  providers: OcrProviderConfig[],
  pdfPath: string,
  existingRegions: OcrRegion[],
): Promise<void> {
  for (const config of providers) {
    try {
      const supplementRegions = await callProvider(config, pdfPath);
      const multimodal = supplementRegions.filter(
        (r) => r.type === "table" || r.type === "image" || r.type === "chart",
      );
      if (multimodal.length === 0) continue;

      const seen = new Set(existingRegions.map((r) => `${r.pageNum}:${r.type}`));
      const novel = multimodal.filter((r) => !seen.has(`${r.pageNum}:${r.type}`));
      if (novel.length > 0) {
        target.push(...novel);
        console.log(`[OCR] Fallback supplement: +${novel.length} multimodal regions from ${config.provider}`);
      }
      return; // one supplement is enough
    } catch {
      continue;
    }
  }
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
