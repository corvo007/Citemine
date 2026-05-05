import { BaseStep } from "@/Lib/Pipeline/BaseStep";
import type { StepContext } from "@/Lib/Pipeline/BaseStep";
import { safeAwait } from "@/Lib/Result";
import { resolvePdfUrl, resolvePdfUrlRace } from "@/Services/Online/PdfSourceDispatch";
import { headCheckPdfUrl } from "@/Providers/Download/FetchDownload";
import { downloadPdf } from "@/Services/Ingestion/DownloadDispatch";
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
    const resolvedUrl = await resolve(paper, pdfSourceProviders, headCheckPdfUrl, signal, traceOpts);
    if (resolvedUrl == null || resolvedUrl.length === 0) return null;

    // Phase 2: Download with DOI re-resolve retry
    const downloaded = await this.tryDownload(
      paper,
      resolvedUrl,
      savePath,
      pdfSourceProviders,
      downloadProviders,
      signal,
      traceOpts,
    );
    if (!downloaded) return null;

    return { pdfPath: savePath };
  }

  /**
   * Attempt download with DOI fallback.
   * Attempt 1: initialUrl via downloadPdf (fetch → browser cascade in DownloadDispatch).
   * Attempt 2: If initialUrl was a direct pdfUrl and DOI is available, re-resolve via DOI providers.
   */
  private async tryDownload(
    paper: NormalizedPaper,
    initialUrl: string,
    savePath: string,
    pdfSourceProviders: PdfSourceProviderConfig[],
    downloadProviders: DownloadProviderConfig[],
    signal?: AbortSignal,
    traceOpts?: { tracer?: Tracer; pid?: number; tid?: number },
  ): Promise<boolean> {
    // Attempt 1: the initially resolved URL
    const r1 = await safeAwait(downloadPdf(initialUrl, savePath, downloadProviders, signal, traceOpts));
    if (r1.ok) return true;
    log.warn({ module: "DownloadStep" }, `Primary URL failed: ${r1.error.message}`);

    // Attempt 2: DOI re-resolve (only when initial was a direct pdfUrl from search results)
    if (paper.pdfUrl != null && paper.pdfUrl === initialUrl && paper.doi != null) {
      const doiUrl = await resolvePdfUrl(
        { pdfUrl: null, doi: paper.doi },
        pdfSourceProviders,
        headCheckPdfUrl,
        signal,
        traceOpts,
      );
      if (doiUrl != null && doiUrl !== initialUrl) {
        const r2 = await safeAwait(downloadPdf(doiUrl, savePath, downloadProviders, signal, traceOpts));
        if (r2.ok) return true;
        log.warn({ module: "DownloadStep" }, `DOI fallback failed: ${r2.error.message}`);
      }
    }

    return false;
  }
}

export const downloadStep = new DownloadStepImpl();
