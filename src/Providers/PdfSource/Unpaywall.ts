import { withRetry } from "@/Lib/Retry";
import { z } from "zod";

const unpaywallResponseSchema = z
  .object({
    doi: z.string(),
    is_oa: z.boolean(),
    best_oa_location: z
      .object({
        url_for_pdf: z.string().nullable(),
        url: z.string(),
      })
      .passthrough()
      .nullable(),
  })
  .passthrough();

/** Get PDF URL via Unpaywall for a given DOI */
export async function getPdfUrl(doi: string, email: string): Promise<string | null> {
  return withRetry(
    async () => {
      const response = await fetch(
        `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`,
        { signal: AbortSignal.timeout(10_000) },
      );

      if (response.status === 404) return null;
      if (!response.ok) {
        throw new Error(`Unpaywall API error: ${response.status} ${await response.text()}`);
      }

      const data = unpaywallResponseSchema.parse(await response.json());
      // Only return url_for_pdf — url is typically a landing page (doi.org, publisher HTML)
      return data.best_oa_location?.url_for_pdf ?? null;
    },
    { label: "Unpaywall lookup", attempts: 2, baseDelayMs: 1000 },
  );
}
