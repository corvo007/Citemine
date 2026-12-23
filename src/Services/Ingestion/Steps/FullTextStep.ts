import { BaseStep } from "@/Lib/Pipeline/BaseStep";
import type { StepContext } from "@/Lib/Pipeline/BaseStep";
import { tryExtractFullText } from "@/Providers/FullText";
import type { ExtractedFullText } from "@/Providers/FullText/Types";
import type { ProviderAttempt } from "@/Lib/Pipeline/ProviderAttempt";
import type { NormalizedPaper } from "@/Types/Retrieval";
import type { FullTextGlobalConfig, FullTextProviderConfig } from "@/Types/ProviderSettings";
import { getSettings } from "@/Services/Settings";

export interface FullTextInput {
  paper: NormalizedPaper;
  globalConfig: FullTextGlobalConfig;
  providers: FullTextProviderConfig[];
  /** Filled with each API, publisher-HTML and PMC attempt, whether or not the step succeeds. */
  attempts?: ProviderAttempt[];
}

export interface FullTextOutput {
  fullText: ExtractedFullText;
}

/**
 * Full-text extraction step (HTML/API scraping).
 * Returns null on failure — caller falls through to download path.
 */
class FullTextStepImpl extends BaseStep<FullTextInput, FullTextOutput | null> {
  name = "fulltext";

  /**
   * Strategies run one after another and linked table pages are fetched serially, each with its own
   * timeout, so nothing else bounds the whole step. 11-01–11-07: 289 full-text steps took at most
   * 15.6 s; twice that leaves the normal case alone and ends a stuck one, which then tries the PDF.
   */
  protected override readonly deadlineMs = 30_000;

  /** null = "step failed gracefully, proceed to next fallback" */
  protected override getFallback(_input: FullTextInput, _err: Error): null {
    return null;
  }

  protected async execute(input: FullTextInput, ctx: StepContext): Promise<FullTextOutput | null> {
    const traceOpts = ctx.tracer != null ? { tracer: ctx.tracer, pid: ctx.tracerPid, tid: ctx.tracerTid } : undefined;
    const fullText = await tryExtractFullText(
      input.paper,
      input.globalConfig,
      input.providers,
      getSettings().retrieval.minArticleWords,
      traceOpts,
      ctx.signal,
      input.attempts,
    );
    if (fullText == null) return null;
    return { fullText };
  }
}

export const fullTextStep = new FullTextStepImpl();
