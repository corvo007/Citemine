import { connectorStatus, downloadUsingBrowser } from "@/Services/BrowserConnector/Bridge";
import { BaseStep } from "@/Lib/Pipeline/BaseStep";
import type { StepContext } from "@/Lib/Pipeline/BaseStep";
import { safeAwait } from "@/Lib/Result";
import { resolvePdfUrl, resolvePdfUrlRace, type ResolvedPdf } from "@/Services/Online/PdfSourceDispatch";
import { headCheckPdfUrl } from "@/Providers/Download/FetchDownload";
import { downloadPdf } from "@/Services/Ingestion/DownloadDispatch";
import type { ProviderAttempt, TraceOpts } from "@/Lib/Pipeline/ProviderAttempt";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { ExtractedFullText } from "@/Providers/FullText/Types";
import type { PdfSourceProviderConfig, DownloadProviderConfig } from "@/Types/ProviderSettings";
import { log } from "@/Lib/Logger";
import { stat, readFile, unlink } from "node:fs/promises";

export interface DownloadInput {
  paper: NormalizedPaper;
  savePath: string;
  pdfSourceProviders: PdfSourceProviderConfig[];
  downloadProviders: DownloadProviderConfig[];
  acquisitionMode?: "fallback" | "race";
  /** Restrict execution to headless HTTP downloaders or the browser-extension fallback; defaults to both. */
  phase?: "all" | "headless" | "browser_only";
}

export interface DownloadOutput {
  pdfPath: string;
  fullText?: ExtractedFullText;
  provider: string;
  resolveAttempts?: ProviderAttempt[];
  downloadAttempts?: ProviderAttempt[];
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
    const { paper, savePath, pdfSourceProviders, acquisitionMode, phase = "all" } = input;
    const downloadProviders = input.downloadProviders.filter((p) => p.provider !== "browser_extension");
    const extension = input.downloadProviders.find((p) => p.provider === "browser_extension" && p.enabled);
    const signal = ctx.signal;
    const traceOpts = ctx.tracer != null ? { tracer: ctx.tracer, pid: ctx.tracerPid, tid: ctx.tracerTid } : undefined;

    // Phase 1: Resolve URL — race or fallback based on config
    if (phase !== "browser_only") {
      const resolve = acquisitionMode === "race" ? resolvePdfUrlRace : resolvePdfUrl;
      try {
        const resolved = await resolve(paper, pdfSourceProviders, headCheckPdfUrl, signal, traceOpts);
        if (resolved != null) {
          const result = await this.tryDownload(
            paper,
            resolved,
            savePath,
            pdfSourceProviders,
            downloadProviders,
            signal,
            traceOpts,
          );
          if (result != null)
            return {
              pdfPath: savePath,
              provider: result.provider,
              resolveAttempts: result.resolveAttempts ?? resolved.attempts,
              downloadAttempts: result.downloadAttempts,
            };
        }
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof Error && error.name === "AbortError") throw error;
        log.warn(
          { module: "DownloadStep" },
          `Ordinary PDF acquisition failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    // Browser authentication is the final acquisition fallback, after ordinary
    // PDF sources/downloaders are exhausted (including no URL being resolved).
    const articleUrl = paper.landingPageUrl ?? (paper.doi != null ? `https://doi.org/${paper.doi}` : paper.pdfUrl);
    if (phase !== "headless" && extension != null && articleUrl != null && connectorStatus().connected) {
      try {
        const receipt = await downloadUsingBrowser(
          { articleUrl, doi: paper.doi ?? undefined, title: paper.title },
          savePath,
          extension.timeoutMs,
          ctx.signal,
          true,
          { paperId: ctx.paperId, tracer: ctx.tracer },
        );
        return {
          pdfPath: receipt?.fullText ? "" : savePath,
          fullText: receipt?.fullText,
          provider: "browser_extension",
        };
      } catch (error) {
        ctx.signal?.throwIfAborted();
        log.warn(
          { module: "DownloadStep" },
          `Browser connector: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return null;
  }

  /**
   * Keep trying sources until a candidate downloads as an accepted PDF.
   * Each URL is attempted once across the winner, supplied alternates and DOI sources.
   */
  private async tryDownload(
    paper: NormalizedPaper,
    initial: ResolvedPdf,
    savePath: string,
    pdfSourceProviders: PdfSourceProviderConfig[],
    downloadProviders: DownloadProviderConfig[],
    signal?: AbortSignal,
    traceOpts?: TraceOpts,
  ): Promise<{ provider: string; downloadAttempts: ProviderAttempt[]; resolveAttempts?: ProviderAttempt[] } | null> {
    const tried = new Set<string>();
    let downloadAttempts: ProviderAttempt[] = [];
    const accept = async (candidate: ResolvedPdf): Promise<boolean> => {
      signal?.throwIfAborted();
      if (tried.has(candidate.url)) return false;
      tried.add(candidate.url);
      const result = await safeAwait(downloadPdf(candidate.url, savePath, downloadProviders, signal, traceOpts));
      signal?.throwIfAborted();
      if (!result.ok) {
        if (result.error.name === "AbortError") throw result.error;
        log.warn({ module: "DownloadStep" }, `${candidate.provider} download failed: ${result.error.message}`);
        return false;
      }
      if (await isSuspiciousPdf(savePath)) {
        log.warn({ module: "DownloadStep" }, `${candidate.provider} returned a suspicious PDF; trying other sources`);
        await unlink(savePath);
        return false;
      }
      downloadAttempts = result.data.attempts;
      return true;
    };
    if (await accept(initial)) return { provider: initial.provider, downloadAttempts };

    // Attempt 2: try alternate PDF URLs before expensive DOI re-resolve
    if (paper.pdfUrlAlternates != null && paper.pdfUrlAlternates.length > 0) {
      for (const alt of paper.pdfUrlAlternates) {
        const provider = `${initial.provider}:alternate`;
        if (await accept({ url: alt, provider })) return { provider, downloadAttempts };
      }
    }

    // DOI fallback validates the download itself, so a failed URL cannot end the search.
    if (paper.doi != null) {
      const doiResolved = await resolvePdfUrl(
        { pdfUrl: null, doi: paper.doi },
        pdfSourceProviders,
        headCheckPdfUrl,
        signal,
        traceOpts,
        accept,
      );
      if (doiResolved != null)
        return { provider: doiResolved.provider, downloadAttempts, resolveAttempts: doiResolved.attempts };
    }

    return null;
  }
}

export const downloadStep = new DownloadStepImpl();

// ─── Suspicious PDF detection ─────────────────────────────────────────────────
//
// Many publishers serve a 1-page "preview" or "cover page" PDF when the user
// doesn't have institutional access. These are useless for extraction — they
// contain only the title/abstract or a paywall notice.
//
// Heuristic: file size < 50KB AND only 1 page → suspicious.
// We check file size (cheap) first; page count check (requires reading the file)
// only triggers for small files.

const SUSPICIOUS_MAX_SIZE = 50_000; // 50KB — academic papers are almost always larger

async function isSuspiciousPdf(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    if (info.size >= SUSPICIOUS_MAX_SIZE) return false;

    // Small file — check if it's a real multi-page paper or a 1-page stub.
    const buf = await readFile(filePath);
    // Count "/Type /Page" occurrences (excludes /Pages which is the parent node)
    const content = buf.toString("latin1");
    const pageMatches = content.match(/\/Type\s*\/Page(?!\s*s)/g);
    const pageCount = pageMatches?.length ?? 0;

    if (pageCount <= 1) return true;
    return false;
  } catch (err) {
    // If we can't read the file, don't block — let downstream handle it
    log.warn({ module: "DownloadStep" }, `Could not inspect ${filePath} for a stub PDF: ${(err as Error).message}`);
    return false;
  }
}
