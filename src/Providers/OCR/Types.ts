import type { ContentRegion } from "@/Types/Retrieval";
import type { OcrProviderConfig } from "@/Types/ProviderSettings";
import type { StageSpanTarget } from "@/Lib/Pipeline/StageTimings";

const UNREADABLE_PDF = "UnreadablePdfError";

/**
 * The file itself cannot be read as a PDF (it is not one, or it has no pages): no other OCR provider
 * can do better, so it is not sent to one. Known by its name, which survives the extraction thread.
 */
export class UnreadablePdfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = UNREADABLE_PDF;
  }
}

export function isUnreadablePdf(err: unknown): boolean {
  return err instanceof Error && err.name === UNREADABLE_PDF;
}

/** Options passed from Services layer to OCR providers */
export interface OcrParseOptions {
  /** Skip image download/extraction — saves network I/O (online) and sharp CPU (local) */
  skipImages?: boolean;
  signal?: AbortSignal;
  /** The run's trace, for providers that time their stages (the local extractor). */
  trace?: StageSpanTarget;
}

/** Unified interface every OCR provider must implement. Generic param narrows config type. */
export interface OcrAdapter<P extends OcrProviderConfig["provider"] = OcrProviderConfig["provider"]> {
  parse(
    config: Extract<OcrProviderConfig, { provider: P }>,
    pdfPath: string,
    options?: OcrParseOptions,
  ): Promise<ContentRegion[]>;
  /** Load what the first parse would (models, sessions) ahead of it, in the background; idempotent, never throws. */
  prewarm?(): void;
}
