import { withRetry } from "@/Lib/Retry";
import { extractDomain, parseYear } from "@/Lib/DomainUtils";
import type { NormalizedPaper } from "@/Types/Retrieval";

/** arXiv Atom entry (parsed from XML response) */
export interface ArxivEntry {
  arxivId: string;
  title: string;
  summary: string;
  authors: string[];
  published: string;
  pdfUrl: string | null;
  doi: string | null;
  journalRef: string | null;
}

const ARXIV_API = "https://export.arxiv.org/api/query";

/** Search arXiv via the public Atom API */
export async function searchArxiv(query: string, limit: number): Promise<ArxivEntry[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        search_query: query,
        start: "0",
        max_results: String(limit),
        sortBy: "relevance",
        sortOrder: "descending",
      });

      const response = await fetch(`${ARXIV_API}?${params.toString()}`, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) {
        throw new Error(`arXiv API error: ${response.status} ${await response.text()}`);
      }

      const xml = await response.text();
      return parseAtomEntries(xml);
    },
    { label: "arXiv search", attempts: 2, baseDelayMs: 3000 },
  );
}

/** Parse Atom XML into ArxivEntry[] */
function parseAtomEntries(xml: string): ArxivEntry[] {
  const entries: ArxivEntry[] = [];
  const blocks = xml.split(/<entry>/);

  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];
    if (block === undefined) continue;
    const end = block.indexOf("</entry>");
    if (end === -1) continue;
    const content = block.substring(0, end);

    const id = extractTag(content, "id");
    const title = extractTag(content, "title")?.replace(/\s+/g, " ").trim();
    const summary = extractTag(content, "summary")?.replace(/\s+/g, " ").trim();
    const published = extractTag(content, "published");

    if (id == null || title == null || summary == null || published == null) continue;

    const authors: string[] = [];
    for (const m of content.matchAll(/<author>\s*<name>([^<]+)<\/name>/g)) {
      const captured = m[1];
      if (captured != null) authors.push(captured.trim());
    }

    const pdfMatch = content.match(/<link[^>]+title="pdf"[^>]+href="([^"]+)"/);
    const doiMatch = content.match(/<arxiv:doi[^>]*>([^<]+)<\/arxiv:doi>/);
    const journalMatch = content.match(/<arxiv:journal_ref[^>]*>([^<]+)<\/arxiv:journal_ref>/);

    entries.push({
      arxivId: id.trim(),
      title,
      summary,
      authors,
      published: published.trim(),
      pdfUrl: pdfMatch?.[1] ?? null,
      doi: doiMatch?.[1]?.trim() ?? null,
      journalRef: journalMatch?.[1]?.trim() ?? null,
    });
  }

  return entries;
}

function extractTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`));
  return match?.[1] ?? null;
}

// ─── Normalizer ───

/** Convert arXiv Atom entry to NormalizedPaper */
export function normalizeArxivEntry(p: ArxivEntry): NormalizedPaper {
  const doi = p.doi ?? null;
  const landingPageUrl = doi != null ? `https://doi.org/${doi}` : (p.pdfUrl?.replace("/pdf/", "/abs/") ?? null);
  return {
    doi,
    title: p.title ?? "Untitled",
    authors: p.authors ?? [],
    year: parseYear(p.published),
    citationCount: null,
    isRetracted: false,
    pdfUrl: p.pdfUrl ?? null,
    landingPageUrl,
    publisherDomain: extractDomain(landingPageUrl),
    journal: p.journalRef ?? null,
    abstract: p.summary ?? null,
  };
}
