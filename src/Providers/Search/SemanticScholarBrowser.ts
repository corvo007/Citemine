import { z } from "zod";
import type { S2Paper } from "@/Providers/Search/SemanticScholar";
import { normalizeS2Paper } from "@/Providers/Search/SemanticScholar";
import { getBrowserContext } from "@/Lib/Browser";
import type { SearchAdapter } from "./types";

const S2InternalResultSchema = z
  .object({
    id: z.string(),
    title: z.object({ text: z.string() }),
    structuredAuthors: z.array(
      z.object({ firstName: z.string(), middleNames: z.array(z.string()), lastName: z.string() }).passthrough(),
    ),
    year: z
      .object({ text: z.string() })
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    venue: z
      .object({ text: z.string() })
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    journal: z
      .object({ name: z.string().optional() })
      .passthrough()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    doiInfo: z
      .object({ doi: z.string(), doiUrl: z.string() })
      .passthrough()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    citationStats: z.object({ numCitations: z.number() }).passthrough(),
    primaryPaperLink: z
      .object({ url: z.string(), linkType: z.string() })
      .passthrough()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    alternatePaperLinks: z
      .array(z.object({ url: z.string(), linkType: z.string() }).passthrough())
      .optional()
      .default([]),
    isPdfVisible: z.boolean(),
    paperAbstract: z
      .object({ text: z.string() })
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    fieldsOfStudy: z.array(z.string()).optional().default([]),
  })
  .passthrough();

type S2InternalResult = z.infer<typeof S2InternalResultSchema>;

const S2InternalResponseSchema = z
  .object({
    totalResults: z.number(),
    results: z.array(S2InternalResultSchema),
  })
  .passthrough();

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
    const data = S2InternalResponseSchema.parse(await apiResponse.json());

    return data.results.slice(0, limit).map(mapToS2Paper);
  } finally {
    await page.close();
  }
}

function mapToS2Paper(r: S2InternalResult): S2Paper {
  const pdfUrl = findPdfUrl(r);
  const year = r.year != null ? parseInt(r.year.text, 10) : null;

  return {
    paperId: r.id,
    externalIds: r.doiInfo != null ? { DOI: r.doiInfo.doi } : null,
    title: r.title.text,
    authors: r.structuredAuthors.map((a) => ({
      name: [a.firstName, ...a.middleNames, a.lastName].filter(Boolean).join(" "),
    })),
    year: Number.isNaN(year) ? null : year,
    citationCount: r.citationStats.numCitations,
    isOpenAccess: r.isPdfVisible,
    openAccessPdf: pdfUrl != null ? { url: pdfUrl } : null,
    abstract: r.paperAbstract?.text ?? null,
    journal: r.journal?.name != null ? { name: r.journal.name } : null,
    isRetracted: false, // Internal API doesn't expose retraction status
  };
}

function findPdfUrl(r: S2InternalResult): string | null {
  // Check primary link
  if (r.primaryPaperLink != null) {
    const url = r.primaryPaperLink.url;
    if (url.includes(".pdf") || url.includes("arxiv.org")) return url;
  }
  // Check alternate links
  for (const link of r.alternatePaperLinks ?? []) {
    if (link.url.includes(".pdf") || link.url.includes("arxiv.org")) return link.url;
  }
  // Fallback to primary link if PDF is visible
  if (r.isPdfVisible && r.primaryPaperLink != null) return r.primaryPaperLink.url;
  return null;
}

export const adapter: SearchAdapter<"semantic_scholar_browser"> = {
  async search(config, _plan, plain, limit, _signal) {
    return (await searchS2Browser(plain, limit, config.timeoutMs)).map(normalizeS2Paper);
  },
};
