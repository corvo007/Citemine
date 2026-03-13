import { withRetry } from "@/Lib/Retry";

interface UnpaywallResponse {
  doi: string;
  is_oa: boolean;
  best_oa_location: {
    url_for_pdf: string | null;
    url: string;
  } | null;
}

/** Get PDF URL via Unpaywall for a given DOI */
export async function getPdfUrl(doi: string, email: string): Promise<string | null> {
  return withRetry(
    async () => {
      const response = await fetch(
        `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`,
      );

      if (response.status === 404) return null;
      if (!response.ok) {
        throw new Error(`Unpaywall API error: ${response.status} ${await response.text()}`);
      }

      const data = (await response.json()) as UnpaywallResponse;
      return data.best_oa_location?.url_for_pdf ?? data.best_oa_location?.url ?? null;
    },
    { label: "Unpaywall lookup", attempts: 2, baseDelayMs: 1000 },
  );
}
