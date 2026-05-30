import { BaseStep } from "@/Lib/Pipeline/BaseStep";
import type { StepContext } from "@/Lib/Pipeline/BaseStep";
import { safeAwait } from "@/Lib/Result";
import {
  resolvePdfUrl,
  resolvePdfUrlRace,
  type ResolvedPdf,
  type ResolveAttempt,
} from "@/Services/Online/PdfSourceDispatch";
import { headCheckPdfUrl } from "@/Providers/Download/FetchDownload";
import { downloadPdf, type DownloadAttempt } from "@/Services/Ingestion/DownloadDispatch";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { PdfSourceProviderConfig, DownloadProviderConfig } from "@/Types/Settings";
import type { Tracer } from "@/Lib/Pipeline/Tracer";
import { log } from "@/Lib/Logger";

export interface DownloadInput {
  paper: NormalizedPaper;
  savePath: string;
  pdfSourceProviders: PdfSourceProviderConfig[];
  downloadProviders: DownloadProviderConfig[];
  acquisitionMode?: "fallback" | "race";
}

export interface DownloadOutput {
  pdfPath: string;
  provider: string;
  resolveAttempts?: ResolveAttempt[];
  downloadAttempts?: DownloadAttempt[];
}

/**
 * PDF download step: resolve URL → download → DOI re-resolve retry.
 * Returns null on failure — caller falls through to metadata fallback.
 *
 * Absorbs the former tryDownloadPdf logic from OnlineSearch.
 */
class DownloadStepImpl extends BaseStep<DownloadInput, DownloadOutput | null> {
  name = "download";

  /** null = "download failed, proceed to metadata fallback" */
  protected override getFallback(_input: DownloadInput, _err: Error): null {
    return null;
  }

  protected async execute(input: DownloadInput, ctx: StepContext): Promise<DownloadOutput | null> {
    const { paper, savePath, pdfSourceProviders, downloadProviders, acquisitionMode } = input;
    const signal = ctx.signal;
    const traceOpts = ctx.tracer != null ? { tracer: ctx.tracer, pid: ctx.tracerPid, tid: ctx.tracerTid } : undefined;

    // Phase 1: Resolve URL — race or fallback based on config
    const resolve = acquisitionMode === "race" ? resolvePdfUrlRace : resolvePdfUrl;
    const resolved = await resolve(paper, pdfSourceProviders, headCheckPdfUrl, signal, traceOpts);
    if (resolved == null) return null;

    // Phase 2: Download with DOI re-resolve retry
    const result = await this.tryDownload(
      paper,
      resolved,
      savePath,
      pdfSourceProviders,
      downloadProviders,
      signal,
      traceOpts,
    );
    if (result == null) return null;

    return {
      pdfPath: savePath,
      provider: result.provider,
      resolveAttempts: resolved.attempts,
      downloadAttempts: result.downloadAttempts,
    };
  }

  /**
   * Attempt download with DOI fallback.
   * Attempt 1: initialUrl via downloadPdf (fetch → browser cascade in DownloadDispatch).
   * Attempt 2: If initialUrl was a direct pdfUrl and DOI is available, re-resolve via DOI providers.
   */
  private async tryDownload(
    paper: NormalizedPaper,
    initial: ResolvedPdf,
    savePath: string,
    pdfSourceProviders: PdfSourceProviderConfig[],
    downloadProviders: DownloadProviderConfig[],
    signal?: AbortSignal,
    traceOpts?: { tracer?: Tracer; pid?: number; tid?: number },
  ): Promise<{ provider: string; downloadAttempts: DownloadAttempt[] } | null> {
    // Attempt 1: the initially resolved URL
    const r1 = await safeAwait(downloadPdf(initial.url, savePath, downloadProviders, signal, traceOpts));
    if (r1.ok) return { provider: initial.provider, downloadAttempts: r1.data.attempts };
    log.warn({ module: "DownloadStep" }, `Primary URL failed: ${r1.error.message}`);

    // Attempt 2: try alternate PDF URLs before expensive DOI re-resolve
    if (paper.pdfUrlAlternates != null && paper.pdfUrlAlternates.length > 0) {
      for (const alt of paper.pdfUrlAlternates) {
        if (alt === initial.url) continue;
        const rAlt = await safeAwait(downloadPdf(alt, savePath, downloadProviders, signal, traceOpts));
        if (rAlt.ok) return { provider: `${initial.provider}:alternate`, downloadAttempts: rAlt.data.attempts };
      }
    }

    // Attempt 3: DOI re-resolve (only when initial was a direct pdfUrl from search results)
    if (paper.pdfUrl != null && paper.pdfUrl === initial.url && paper.doi != null) {
      const doiResolved = await resolvePdfUrl(
        { pdfUrl: null, doi: paper.doi },
        pdfSourceProviders,
        headCheckPdfUrl,
        signal,
        traceOpts,
      );
      if (doiResolved != null && doiResolved.url !== initial.url) {
        const r2 = await safeAwait(downloadPdf(doiResolved.url, savePath, downloadProviders, signal, traceOpts));
        if (r2.ok) return { provider: doiResolved.provider, downloadAttempts: r2.data.attempts };
        log.warn({ module: "DownloadStep" }, `DOI fallback failed: ${r2.error.message}`);
      }
    }

    return null;
  }
}

export const downloadStep = new DownloadStepImpl();
