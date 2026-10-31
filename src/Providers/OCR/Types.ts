import type { ContentRegion } from "@/Types/Retrieval";
import type { OcrProviderConfig } from "@/Types/Settings";

/** Options passed from Services layer to OCR providers */
export interface OcrParseOptions {
  /** Skip image download/extraction — saves network I/O (online) and sharp CPU (local) */
  skipImages?: boolean;
  signal?: AbortSignal;
}

/** Unified interface every OCR provider must implement. Generic param narrows config type. */
export interface OcrAdapter<P extends OcrProviderConfig["provider"] = OcrProviderConfig["provider"]> {
  parse(
    config: Extract<OcrProviderConfig, { provider: P }>,
    pdfPath: string,
    options?: OcrParseOptions,
  ): Promise<ContentRegion[]>;
}
