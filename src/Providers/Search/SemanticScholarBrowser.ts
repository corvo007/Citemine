import type { S2Paper } from "@/Providers/Search/SemanticScholar";
import { normalizeS2Paper } from "@/Providers/Search/SemanticScholar";
import { mapInternalResultToS2Paper, s2InternalResponseSchema } from "@/Providers/Search/SemanticScholarInternalShared";
import { getBrowserContext } from "@/Lib/Browser";
import type { SearchAdapter } from "./types";

/**
 * Search Semantic Scholar via browser (bypasses API rate limits).
 * Opens a Patchright browser, navigates to S2 search page, and intercepts
 * the internal `/api/1/search` JSON response — no DOM scraping needed.
 */
export async function searchS2Browser(query: string, limit: number, timeoutMs: number): Promise<S2Paper[]> {
  const context = await getBrowserContext();
  const page = await context.newPage();

  try {
    // Set up response interception BEFORE navigation
    const apiResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/api/1/search") && res.status() === 200,
      { timeout: timeoutMs },
    );

    const encodedQuery = encodeURIComponent(query);
    await page.goto(`https://www.semanticscholar.org/search?q=${encodedQuery}&sort=relevance`, {
      timeout: timeoutMs,
      waitUntil: "commit",
    });

    const apiResponse = await apiResponsePromise;
    const data = s2InternalResponseSchema.parse(await apiResponse.json());

    return data.results.slice(0, limit).map(mapInternalResultToS2Paper);
  } finally {
    await page.close();
  }
}

export const adapter: SearchAdapter<"semantic_scholar_browser"> = {
  async search(config, _plan, plain, limit, _signal) {
    return (await searchS2Browser(plain, limit, config.timeoutMs)).map(normalizeS2Paper);
  },
};
