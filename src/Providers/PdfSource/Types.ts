import type { PdfSourceProviderConfig } from "@/Types/ProviderSettings";

/** Unified interface every PDF source provider must implement: candidate PDF URLs for a DOI, best first ([] when it has none). Generic param narrows config type. */
export interface PdfSourceAdapter<P extends PdfSourceProviderConfig["provider"] = PdfSourceProviderConfig["provider"]> {
  resolve(
    config: Extract<PdfSourceProviderConfig, { provider: P }>,
    doi: string,
    signal?: AbortSignal,
  ): Promise<string[]>;
}
