import { fullTextStep, type FullTextOutput } from "@/Services/Ingestion/Steps/FullTextStep";
import { downloadStep, type DownloadOutput } from "@/Services/Ingestion/Steps/DownloadStep";
import { discardStagedPdf } from "@/Services/Ingestion/ContentStore";
import type { Semaphore } from "@/Lib/Concurrency/Semaphore";
import type { StepContext, StepResult } from "@/Lib/Pipeline/BaseStep";
import type { ProviderAttempt } from "@/Lib/Pipeline/ProviderAttempt";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type {
  DownloadProviderConfig,
  FullTextGlobalConfig,
  FullTextProviderConfig,
  PdfSourceProviderConfig,
} from "@/Types/ProviderSettings";
import { PID, type Tracer } from "@/Lib/Pipeline/Tracer";

/** Head start for fast publisher API/HTML (~0.4-1.1s) before overlapping headless PDF resolution in race mode. */
const SPECULATIVE_PDF_DELAY_MS = 1500;
/** Extra grace given to fullText once headless PDF finishes first, so structured text still wins when nearly done. */
const FULLTEXT_PREFERENCE_GRACE_MS = 1500;

export interface AcquisitionRaceInput {
  paper: NormalizedPaper;
  workId: string;
  libraryId: string;
  savePath: string;
  fullText: FullTextGlobalConfig;
  fullTextProviders: FullTextProviderConfig[];
  pdfSourceProviders: PdfSourceProviderConfig[];
  downloadProviders: DownloadProviderConfig[];
  acquisitionMode?: "fallback" | "race";
  semaphores: Record<string, Semaphore>;
  ftAttempts: ProviderAttempt[];
  signal?: AbortSignal;
  tracer?: Tracer;
  tid?: number;
}

export interface AcquisitionRaceOutcome {
  ftStart: number;
  ftResult: StepResult<FullTextOutput | null> | null;
  ftMs: number;
  dlStart: number;
  dlResult: StepResult<DownloadOutput | null> | null;
  dlMs: number;
}

function stepCtx(
  workId: string,
  libraryId: string,
  semaphores: Record<string, Semaphore>,
  signal?: AbortSignal,
  tracer?: Tracer,
  tid?: number,
): StepContext {
  return { paperId: workId, libraryId, semaphores, signal, tracer, tracerPid: PID.ACQUISITION, tracerTid: tid };
}

function waitTimer(ms: number, signal?: AbortSignal): Promise<"timeout"> {
  return new Promise<"timeout">((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve("timeout");
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve("timeout");
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function cancelWithAbortError(controller: AbortController, label: string): void {
  const err = new Error(label);
  err.name = "AbortError";
  controller.abort(err);
}

/**
 * Overlap headless PDF resolution/download behind slow full-text/PMC fallback in race mode.
 * Fast publisher API/HTML (<1.5s) never starts PDF traffic; if PDF finishes first, full-text gets a
 * short grace window so clean structured text still wins without blocking on a hung PMC lookup.
 * Browser-extension fallback stays strictly last after both full-text and headless PDF fail.
 */
export async function raceFullTextAndPdf(input: AcquisitionRaceInput): Promise<AcquisitionRaceOutcome> {
  const {
    paper,
    workId,
    libraryId,
    savePath,
    fullText,
    fullTextProviders,
    pdfSourceProviders,
    downloadProviders,
    acquisitionMode,
    semaphores,
    ftAttempts,
    signal,
    tracer,
    tid,
  } = input;

  const ftAc = new AbortController();
  const pdfAc = new AbortController();
  const ftSignal = signal != null ? AbortSignal.any([signal, ftAc.signal]) : ftAc.signal;
  const pdfSignal = signal != null ? AbortSignal.any([signal, pdfAc.signal]) : pdfAc.signal;
  const hasExtension = downloadProviders.some((p) => p.provider === "browser_extension" && p.enabled);

  const ftStart = Date.now();
  const ftPromise = fullTextStep.run(
    { paper, globalConfig: fullText, providers: fullTextProviders, attempts: ftAttempts },
    stepCtx(workId, libraryId, semaphores, ftSignal, tracer, tid),
  );
  const ftTagged = ftPromise.then((res) => ({ kind: "ft" as const, res }));

  let dlStart = 0;
  let pdfPromise: Promise<StepResult<DownloadOutput | null>> | null = null;
  const runDownload = (phase: "all" | "headless" | "browser_only", dlSignal: AbortSignal | undefined) =>
    downloadStep
      .run(
        { paper, savePath, pdfSourceProviders, downloadProviders, acquisitionMode, phase },
        stepCtx(workId, libraryId, semaphores, dlSignal, tracer, tid),
      )
      .catch((err: unknown) => {
        discardStagedPdf(savePath);
        throw err;
      });

  const runBrowserFallback = async (
    fallbackResult: StepResult<DownloadOutput | null>,
  ): Promise<{ dlResult: StepResult<DownloadOutput | null>; dlStart: number; dlMs: number }> => {
    if (!hasExtension) return { dlResult: fallbackResult, dlStart, dlMs: Date.now() - dlStart };
    const extStart = Date.now();
    const extResult = await runDownload("browser_only", signal);
    return { dlResult: extResult, dlStart: extStart, dlMs: Date.now() - extStart };
  };

  try {
    // 1. Head start for fast API/HTML full-text before launching headless PDF.
    const headStartAc = new AbortController();
    const headStartSignal = signal != null ? AbortSignal.any([signal, headStartAc.signal]) : headStartAc.signal;
    const first = await Promise.race([ftTagged, waitTimer(SPECULATIVE_PDF_DELAY_MS, headStartSignal)]);
    headStartAc.abort();
    signal?.throwIfAborted();

    if (first !== "timeout") {
      const ftMs = Date.now() - ftStart;
      if (first.res.output != null) {
        return { ftStart, ftResult: first.res, ftMs, dlStart: 0, dlResult: null, dlMs: 0 };
      }
      const seqStart = Date.now();
      const seqResult = await runDownload("all", signal);
      return {
        ftStart,
        ftResult: first.res,
        ftMs,
        dlStart: seqStart,
        dlResult: seqResult,
        dlMs: Date.now() - seqStart,
      };
    }

    // 2. Full-text is taking longer than 1.5s (typically PMC lookup/fetch): overlap headless PDF.
    dlStart = Date.now();
    const pdf = runDownload("headless", pdfSignal);
    pdfPromise = pdf;
    const pdfTagged = pdf.then((res) => ({ kind: "pdf" as const, res }));
    const winner = await Promise.race([ftTagged, pdfTagged]);
    signal?.throwIfAborted();

    if (winner.kind === "ft") {
      const ftMs = Date.now() - ftStart;
      if (winner.res.output != null) {
        cancelWithAbortError(pdfAc, "Full-text won race");
        void pdf.catch(() => undefined).finally(() => discardStagedPdf(savePath));
        return { ftStart, ftResult: winner.res, ftMs, dlStart: 0, dlResult: null, dlMs: 0 };
      }
      const pdfResult = await pdf;
      signal?.throwIfAborted();
      if (pdfResult.output != null) {
        return { ftStart, ftResult: winner.res, ftMs, dlStart, dlResult: pdfResult, dlMs: Date.now() - dlStart };
      }
      const ext = await runBrowserFallback(pdfResult);
      return { ftStart, ftResult: winner.res, ftMs, ...ext };
    }

    // Headless PDF settled before full-text.
    const pdfResult = winner.res;
    const pdfMs = Date.now() - dlStart;
    if (pdfResult.output == null) {
      const ftResult = await ftPromise;
      signal?.throwIfAborted();
      const ftMs = Date.now() - ftStart;
      if (ftResult.output != null) {
        return { ftStart, ftResult, ftMs, dlStart: 0, dlResult: null, dlMs: 0 };
      }
      const ext = await runBrowserFallback(pdfResult);
      return { ftStart, ftResult, ftMs, ...ext };
    }

    // Headless PDF succeeded: give full-text a short grace window so nearly-ready structured text still wins.
    const graceAc = new AbortController();
    const graceSignal = signal != null ? AbortSignal.any([signal, graceAc.signal]) : graceAc.signal;
    const grace = await Promise.race([ftTagged, waitTimer(FULLTEXT_PREFERENCE_GRACE_MS, graceSignal)]);
    graceAc.abort();
    signal?.throwIfAborted();

    if (grace !== "timeout") {
      const ftMs = Date.now() - ftStart;
      if (grace.res.output != null) {
        discardStagedPdf(savePath);
        return { ftStart, ftResult: grace.res, ftMs, dlStart: 0, dlResult: null, dlMs: 0 };
      }
      return { ftStart, ftResult: grace.res, ftMs, dlStart, dlResult: pdfResult, dlMs: pdfMs };
    }

    // Full-text is still hanging past grace: abort it and proceed immediately with the downloaded PDF.
    void ftPromise.catch(() => undefined);
    cancelWithAbortError(ftAc, "PDF won race after full-text grace window");
    const ftMs = Date.now() - ftStart;
    return {
      ftStart,
      ftResult: { output: null, status: "failed", error: "superseded_by_pdf", durationMs: ftMs },
      ftMs,
      dlStart,
      dlResult: pdfResult,
      dlMs: pdfMs,
    };
  } catch (err) {
    void ftPromise.catch(() => undefined);
    cancelWithAbortError(ftAc, "Acquisition cancelled");
    cancelWithAbortError(pdfAc, "Acquisition cancelled");
    if (pdfPromise != null) void pdfPromise.catch(() => undefined).finally(() => discardStagedPdf(savePath));
    else discardStagedPdf(savePath);
    throw err;
  }
}
