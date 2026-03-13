import type { S2Paper } from "@/Providers/Search/SemanticScholar";

/** Internal S2 API response shape (subset of fields we need) */
interface S2InternalResult {
  id: string;
  title: { text: string };
  structuredAuthors: Array<{ firstName: string; middleNames: string[]; lastName: string }>;
  year: { text: string } | null;
  venue: { text: string } | null;
  journal: { name: string } | null;
  doiInfo: { doi: string; doiUrl: string } | null;
  citationStats: { numCitations: number };
  primaryPaperLink: { url: string; linkType: string } | null;
  alternatePaperLinks: Array<{ url: string; linkType: string }>;
  isPdfVisible: boolean;
  paperAbstract: { text: string } | null;
  fieldsOfStudy: string[];
}

interface S2InternalResponse {
  totalResults: number;
  results: S2InternalResult[];
}

/**
 * Search Semantic Scholar via browser (bypasses API rate limits).
 * Opens a Patchright browser, navigates to S2 search page, and intercepts
 * the internal `/api/1/search` JSON response — no DOM scraping needed.
 */
export async function searchS2Browser(query: string, limit: number, timeoutMs: number): Promise<S2Paper[]> {
  const { getBrowser } = await import("@/Lib/Browser");
  const browser = await getBrowser();
  const context = await browser.newContext();

  try {
    const page = await context.newPage();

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
    const data = (await apiResponse.json()) as S2InternalResponse;

    return data.results.slice(0, limit).map(mapToS2Paper);
  } finally {
    await context.close();
  }
}

function mapToS2Paper(r: S2InternalResult): S2Paper {
  const pdfUrl = findPdfUrl(r);
  const year = r.year != null ? parseInt(r.year.text) : null;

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
    journal: r.journal != null ? { name: r.journal.name } : null,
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
