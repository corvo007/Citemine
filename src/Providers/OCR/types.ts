import type { ContentRegion } from "@/Types/Retrieval";
import type { OcrProviderConfig } from "@/Types/Settings";

/** Unified interface every OCR provider must implement. Generic param narrows config type. */
export interface OcrAdapter<P extends OcrProviderConfig["provider"] = OcrProviderConfig["provider"]> {
  parse(config: Extract<OcrProviderConfig, { provider: P }>, pdfPath: string): Promise<ContentRegion[]>;
}
