import type { ProgressLine } from "@/Types/Progress";
import type { ContentRegion } from "@/Types/Retrieval";
import type { OcrProviderConfig } from "@/Types/Settings";
import { getSettings } from "@/Services/Settings";
import { getOcrProvider } from "@/Lib/ProviderRegistry";
import { ServiceUnavailableError } from "@/Lib/ApiError";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";

/**
 * Parse a PDF using configured providers.
 *
 * Provider priority is determined by the order in settings.ocr.providers array.
 * First enabled provider is primary; on failure, falls through to next in order.
 * No provider type is special-cased — configure the order you want in settings.
 *
 * Race mode: when ocrMode="race" and 2+ providers, run all concurrently (first success wins).
 * Fallback mode (default): try providers in order until one succeeds.
 */
export async function parsePdf(
  pdfPath: string,
  onDegradation?: (notice: ProgressLine) => void,
  signal?: AbortSignal,
  traceOpts?: { tracer?: Tracer; pid?: number; tid?: number },
): Promise<ContentRegion[]> {
  const settings = getSettings();
  const { ocr } = settings;
  const skipImages = settings.retrieval.skipImages;
  const active = ocr.providers.filter((p) => p.enabled);

  if (active.length === 0) {
    throw new ServiceUnavailableError("No enabled OCR providers — enable at least one via settings API", "ocr");
  }

  if (ocr.ocrMode === "race" && active.length >= 2) {
    return race(active, pdfPath, onDegradation, signal, skipImages, traceOpts);
  }
  return fallback(active, pdfPath, onDegradation, signal, skipImages, traceOpts);
}

/** Race mode: run all providers concurrently, first success wins. */
async function race(
  active: OcrProviderConfig[],
  pdfPath: string,
  onDegradation?: (notice: ProgressLine) => void,
  signal?: AbortSignal,
  skipImages?: boolean,
  traceOpts?: { tracer?: Tracer; pid?: number; tid?: number },
): Promise<ContentRegion[]> {
  if (signal?.aborted === true) {
    const e = new Error("OCR aborted");
    e.name = "AbortError";
    throw e;
  }
  const promises = active.map(async (config) => {
    const sp = traceOpts?.tracer?.startSpan(`ocr:${config.provider}`, {
      kind: "tool",
      pid: traceOpts.pid,
      tid: traceOpts.tid,
    });
    try {
      const regions = await callProvider(config, pdfPath, skipImages, signal);
      sp?.setAttr("regionCount", regions.length);
      sp?.setAttr(
        "output_chars",
        regions.reduce((sum, r) => sum + r.content.length, 0),
      );
      return { regions, provider: config.provider };
    } catch (err) {
      sp?.setStatus("error");
      sp?.setAttr("error.type", err instanceof Error ? err.constructor.name : "unknown");
      throw err;
    } finally {
      sp?.end();
    }
  });

  try {
    const winner = await Promise.any(promises);
    log.info({ module: "OCR" }, `Race winner: ${winner.provider} for ${pdfPath}`);
    return winner.regions;
  } catch (err) {
    if (signal != null && signal.aborted) {
      const e = new Error("OCR aborted");
      e.name = "AbortError";
      throw e;
    }
    if (err instanceof AggregateError) {
      const messages = err.errors.map((e: unknown) => (e instanceof Error ? e.message : String(e)));
      onDegradation?.({ code: "ocr_all_failed", message: "OCR: all providers failed in race mode" });
      throw new ServiceUnavailableError(`All OCR providers failed:\n${messages.join("\n")}`, "ocr");
    }
    throw err;
  }
}

/** Fallback mode: try providers in order until one succeeds. */
async function fallback(
  active: OcrProviderConfig[],
  pdfPath: string,
  onDegradation?: (notice: ProgressLine) => void,
  signal?: AbortSignal,
  skipImages?: boolean,
  traceOpts?: { tracer?: Tracer; pid?: number; tid?: number },
): Promise<ContentRegion[]> {
  let lastError: Error | null = null;

  for (const [i, config] of active.entries()) {
    if (signal?.aborted === true) {
      const e = new Error("OCR aborted");
      e.name = "AbortError";
      throw e;
    }
    const sp = traceOpts?.tracer?.startSpan(`ocr:${config.provider}`, {
      kind: "tool",
      pid: traceOpts.pid,
      tid: traceOpts.tid,
    });
    try {
      const regions = await callProvider(config, pdfPath, skipImages, signal);
      sp?.setAttr("regionCount", regions.length);
      sp?.setAttr(
        "output_chars",
        regions.reduce((sum, r) => sum + r.content.length, 0),
      );
      sp?.end();
      if (i > 0) {
        log.info({ module: "OCR" }, `Fallback to ${config.provider} succeeded for ${pdfPath}`);
        onDegradation?.({
          code: "ocr_fallback",
          message: `OCR fallback: primary provider failed, using ${config.provider}`,
          metrics: { provider: config.provider },
        });
      }
      return regions;
    } catch (err) {
      sp?.setStatus("error");
      sp?.setAttr("error.type", err instanceof Error ? err.constructor.name : "unknown");
      sp?.end();
      lastError = err instanceof Error ? err : new Error(String(err));
      const isLast = i === active.length - 1;

      if (isLast) throw lastError;
      if (isPermanentFailure(lastError)) throw lastError;

      log.warn({ module: "OCR" }, `${config.provider} failed, trying next provider: ${lastError.message}`);
      onDegradation?.({
        code: "ocr_provider_failed",
        message: `OCR: ${config.provider} failed, trying next provider`,
        metrics: { provider: config.provider },
      });
    }
  }

  throw lastError ?? new Error("[OCR] No enabled providers");
}

/** Dispatch to the appropriate provider implementation */
async function callProvider(
  config: OcrProviderConfig,
  pdfPath: string,
  skipImages?: boolean,
  signal?: AbortSignal,
): Promise<ContentRegion[]> {
  const options = skipImages === true || signal != null ? { skipImages: skipImages === true, signal } : undefined;
  return getOcrProvider(config.provider)(config, pdfPath, options);
}

/** 400 = bad format — won't succeed on any provider */
function isPermanentFailure(err: Error): boolean {
  return err.message.includes("failed: 400");
}
