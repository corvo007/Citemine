import { withRetry } from "@/Lib/Concurrency/Retry";
import { http } from "@/Lib/HttpClient";
import { z } from "zod";
import { isArticlePdfCandidate } from "@/Lib/Acquisition/ArticlePdfUrl";
import type { PdfSourceAdapter } from "./Types";
import { responseError } from "@/Lib/Errors/ResponseError";

export const adapter: PdfSourceAdapter<"unpaywall"> = {
  resolve(config, doi, signal) {
    return getAllPdfUrls(doi, config.email, signal, config.timeoutMs);
  },
};

const oaLocationSchema = z
  .object({
    url_for_pdf: z.string().nullable().optional(),
    url: z.string().nullable(),
    host_type: z.string().nullable().optional(), // "publisher" | "repository"
    version: z.string().nullable().optional(), // "publishedVersion" | "submittedVersion"
  })
  .passthrough();

const unpaywallResponseSchema = z
  .object({
    doi: z.string(),
    is_oa: z.boolean(),
    best_oa_location: oaLocationSchema.nullable(),
    oa_locations: z.array(oaLocationSchema).optional(),
  })
  .passthrough();

/**
 * Get ALL PDF URLs from Unpaywall, sorted by reachability.
 * Repository URLs (PMC, eScholarship, OSTI) are preferred over publisher URLs
 * because they typically have no Cloudflare or paywall protection.
 */
/** `timeoutMs` bounds each request (the unpaywall entry's setting). */
export async function getAllPdfUrls(
  doi: string,
  email: string,
  signal?: AbortSignal,
  timeoutMs = 10_000,
): Promise<string[]> {
  return withRetry(
    async () => {
      const response = await http.fetch(
        `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`,
        { timeout: timeoutMs, signal },
      );

      if (response.status === 404) return [];
      if (!response.ok) {
        throw await responseError("Unpaywall API error", response);
      }

      const data = unpaywallResponseSchema.parse(await response.json());
      const locations = [...(data.oa_locations ?? []), ...(data.best_oa_location ? [data.best_oa_location] : [])];

      // Collect unique PDF URLs, sorted: repository first, then publisher
      const seen = new Set<string>();
      const repoUrls: string[] = [];
      const pubUrls: string[] = [];

      for (const loc of locations) {
        const pdfUrl = loc.url_for_pdf;
        if (pdfUrl == null || pdfUrl.length === 0 || seen.has(pdfUrl) || !isArticlePdfCandidate(pdfUrl)) continue;
        seen.add(pdfUrl);
        if (loc.host_type === "repository") repoUrls.push(pdfUrl);
        else pubUrls.push(pdfUrl);
      }

      return [...repoUrls, ...pubUrls];
    },
    {
      label: "Unpaywall lookup",
      attempts: 2,
      baseDelayMs: 1000,
      signal,
      shouldRetry: (err) => err.name !== "AbortError",
    },
  );
}
