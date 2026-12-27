import type { ProgressLine } from "@/Types/Progress";
import type { ContentRegion } from "@/Types/Retrieval";
import type { OcrProviderConfig } from "@/Types/ProviderSettings";
import { getSettings } from "@/Services/Settings";
import { findOcrProvider, getOcrPrewarm } from "@/Lib/ProviderRouting/ProviderRegistry";
import { ServiceUnavailableError } from "@/Lib/Errors/ApiError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";
import { sniffContent } from "@/Lib/Acquisition/ContentSniff";
import { isUnreadablePdf, UnreadablePdfError } from "@/Providers/OCR/Types";
import type { StageSpanTarget } from "@/Lib/Pipeline/StageTimings";
import { open } from "node:fs/promises";
import { activeRunId, recordRunOcr } from "@/Lib/Telemetry/RunAccumulator";
import { pathCoarseFeatures } from "@/Lib/Telemetry/Sanitize";
import { captureError, errorKind, recordProviderAttempt } from "@/Lib/Telemetry/Telemetry";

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
  const active = ocr.providers.filter((p) => {
    if (!p.enabled) return false;
    if (findOcrProvider(p.provider) == null) {
      log.warn({ module: "OCR" }, `Skipping unloaded OCR provider "${p.provider}"`);
      return false;
    }
    return true;
  });

  if (active.length === 0) {
    throw new ServiceUnavailableError("No enabled OCR providers — enable at least one via settings API", "ocr");
  }
  // A file that is not a PDF (an HTML page saved as .pdf) goes to no provider: the local one would
  // render it as a page with no text layer and pass it on to the paid OCR services.
  const sniffed = sniffContent(await readHead(pdfPath));
  if (sniffed !== "pdf") {
    throw new UnreadablePdfError(`Not a PDF file${sniffed === "html" ? ": it is an HTML page" : ""}`);
  }

  if (ocr.ocrMode === "race" && active.length >= 2) {
    return race(active, pdfPath, onDegradation, signal, skipImages, traceOpts);
  }
  return fallback(active, pdfPath, onDegradation, signal, skipImages, traceOpts);
}

/**
 * A run that may parse PDFs is starting (online search, Deep Research, ingesting papers): the
 * provider that will parse the first one loads its models now, so that PDF does not wait for them.
 * The primary provider in fallback mode, every active one in race mode; a fallback provider runs only
 * when the one before it fails, so it is not loaded ahead.
 */
export function prewarmOcr(): void {
  const { ocr } = getSettings();
  const active = ocr.providers.filter((p) => {
    if (!p.enabled) return false;
    if (findOcrProvider(p.provider) == null) {
      log.warn({ module: "OCR" }, `Skipping unloaded OCR provider "${p.provider}"`);
      return false;
    }
    return true;
  });
  const first = ocr.ocrMode === "race" && active.length >= 2 ? active : active.slice(0, 1);
  for (const config of first) getOcrPrewarm(config.provider)?.();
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
  const raceAc = new AbortController();
  const raceSignal = signal != null ? AbortSignal.any([signal, raceAc.signal]) : raceAc.signal;
  const promises = active.map(async (config) => {
    const sp = traceOpts?.tracer?.startSpan(`ocr:${config.provider}`, {
      kind: "tool",
      pid: traceOpts.pid,
      tid: traceOpts.tid,
    });
    try {
      const regions = await callProvider(config, pdfPath, skipImages, raceSignal, stageTarget(traceOpts, sp?.id));
      if (regions.length === 0) {
        throw new Error(`OCR provider "${config.provider}" returned 0 regions`);
      }
      sp?.setAttr("regionCount", regions.length);
      sp?.setAttr(
        "output_chars",
        regions.reduce((sum, r) => sum + r.content.length, 0),
      );
      return { regions, provider: config.provider };
    } catch (err) {
      if (raceAc.signal.aborted && signal?.aborted !== true) {
        sp?.setAttr("cancelled_by_race_winner", true);
      } else {
        sp?.setStatus("error");
        sp?.setAttr("error.type", err instanceof Error ? err.constructor.name : "unknown");
      }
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
      const messages = err.errors.map(errorText);
      onDegradation?.({
        code: "ocr_all_failed",
        message: "OCR: all providers failed in race mode",
        error: messages.join("; "),
      });
      throw new ServiceUnavailableError(`All OCR providers failed:\n${messages.join("\n")}`, "ocr");
    }
    throw err;
  } finally {
    raceAc.abort();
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
      const regions = await callProvider(config, pdfPath, skipImages, signal, stageTarget(traceOpts, sp?.id));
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
        error: lastError.message,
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
  trace?: StageSpanTarget,
): Promise<ContentRegion[]> {
  const options =
    skipImages === true || signal != null || trace != null
      ? { skipImages: skipImages === true, signal, trace }
      : undefined;
  const started = Date.now();
  const entry = findOcrProvider(config.provider);
  if (entry == null) throw new Error(`OCR provider "${config.provider}" was unloaded`);
  try {
    const regions = await entry.parse(config, pdfPath, options);
    recordOcr(config, pdfPath, started, regions, null);
    return regions;
  } catch (err) {
    recordOcr(config, pdfPath, started, null, err);
    throw err;
  }
}

/** Record per-attempt OCR metrics (`provider_attempts` + per-run accumulator; never sends file name or path). */
function recordOcr(
  config: OcrProviderConfig,
  pdfPath: string,
  started: number,
  regions: ContentRegion[] | null,
  error: unknown,
): void {
  const durationMs = Date.now() - started;
  if (error instanceof Error && error.name === "AbortError") return;
  recordProviderAttempt("ocr", config.provider, { ok: error == null, durationMs, error });
  const pathFeatures = pathCoarseFeatures(pdfPath);
  let sentryEventId: string | undefined;
  if (config.provider === "local_docling" && error != null) {
    const classified = errorKind(error);
    const asError = error instanceof Error ? error : new Error(String(error));
    if (!isUnreadablePdf(asError) && classified !== "no_text_layer" && classified !== "parse_error") {
      sentryEventId = captureError(error, {
        area: "native:local_docling",
        tags: { ocr_provider: "local_docling", error_kind: classified ?? "unknown" },
        contexts: {
          ocr: {
            durationMs,
            pathHasNonAscii: pathFeatures.hasNonAscii,
            pathOver260: pathFeatures.over260,
          },
        },
      });
    }
  }
  const runId = activeRunId();
  if (runId == null) return;
  const pages = regions != null ? new Set(regions.map((r) => r.pageNum)).size : null;
  const tablesFallback =
    regions?.filter(
      (r) => r.extractionIssue?.kind === "table_image_only" || r.extractionIssue?.kind === "table_structure_unverified",
    ).length ?? 0;
  recordRunOcr(runId, {
    durationMs,
    pages,
    ok: error == null,
    pathHasNonAscii: pathFeatures.hasNonAscii,
    pathOver260: pathFeatures.over260,
    tablesFallback,
    sentryEventId: sentryEventId ?? null,
  });
}

/** Where a provider's own stage timings go: under its span, on the paper's row of the run's trace. */
function stageTarget(
  traceOpts: { tracer?: Tracer; pid?: number; tid?: number } | undefined,
  parentId: string | undefined,
): StageSpanTarget | undefined {
  if (traceOpts?.tracer == null) return undefined;
  return { tracer: traceOpts.tracer, pid: traceOpts.pid, tid: traceOpts.tid, parentId };
}

/** The first KB, where a PDF's header must be (PDF 1.7 §7.5.2). */
async function readHead(path: string): Promise<Uint8Array> {
  const file = await open(path, "r");
  try {
    const { buffer, bytesRead } = await file.read(new Uint8Array(1024), 0, 1024, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/** A file no provider can read, or 400 (bad format): the next provider would fail the same way. */
function isPermanentFailure(err: Error): boolean {
  return isUnreadablePdf(err) || err.message.includes("failed: 400");
}
