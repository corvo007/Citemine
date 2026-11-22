import { XMLParser } from "fast-xml-parser";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { http } from "@/Lib/HttpClient";
import { urlHostname } from "@/Lib/Acquisition/UrlHost";
import { parseYear } from "@/Lib/Paper/PublicationYear";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { buildArxivQueries } from "@/Providers/Search/QueryBuilder";
import { cascadeSearch } from "@/Providers/Search/CascadeSearch";
import type { SearchAdapter } from "./Types";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";
import { retractedByTitle } from "@/Lib/Paper/WorkIdentity";
import { responseError } from "@/Lib/Errors/ResponseError";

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
  primaryCategory: string | null;
  comment: string | null;
}

const ARXIV_API = "https://export.arxiv.org/api/query";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  isArray: (_name, jpath) => /\.(entry|author|link|category)$/.test(jpath),
});

/** Recursively extract text from a parsed XML node */
function textOf(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "string") return node;
  if (typeof node === "number" || typeof node === "boolean") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node === "object") {
    return Object.entries(node)
      .filter(([k]) => !k.startsWith("@_"))
      .map(([, v]) => textOf(v))
      .join(" ");
  }
  return "";
}

/** Search arXiv via the public Atom API */
export async function searchArxiv(query: string, limit: number, signal?: AbortSignal): Promise<ArxivEntry[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        search_query: query,
        start: "0",
        max_results: String(limit),
        sortBy: "relevance",
        sortOrder: "descending",
      });

      const response = await http.fetch(`${ARXIV_API}?${params.toString()}`, { timeout: 15_000, signal });
      if (!response.ok) {
        throw await responseError("arXiv API error", response);
      }

      const xml = await response.text();
      return parseAtomEntries(xml);
    },
    {
      label: "arXiv search",
      attempts: 2,
      baseDelayMs: 3000,
      signal,
    },
  );
}

/** Parse Atom XML into ArxivEntry[] using fast-xml-parser */
function parseAtomEntries(xml: string): ArxivEntry[] {
  const doc = parser.parse(xml) as Record<string, unknown>;
  const feed = (doc.feed != null && typeof doc.feed === "object" ? doc.feed : doc) as Record<string, unknown>;
  const rawEntries = asArray(feed.entry);
  const entries: ArxivEntry[] = [];

  for (const entry of rawEntries) {
    if (entry == null || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;

    const id = textOf(e.id).trim();
    const title = textOf(e.title).replace(/\s+/g, " ").trim();
    const summary = textOf(e.summary).replace(/\s+/g, " ").trim();
    const published = textOf(e.published).trim();

    if (id.length === 0 || title.length === 0) continue;

    // Authors
    const authors = asArray(e.author)
      .map((a) => {
        if (a == null || typeof a !== "object") return "";
        return textOf((a as Record<string, unknown>).name).trim();
      })
      .filter((n) => n.length > 0);

    // Links — find PDF link
    const links = asArray(e.link);
    const pdfLink = links.find((l) => {
      if (l == null || typeof l !== "object") return false;
      return (l as Record<string, unknown>)["@_title"] === "pdf";
    });
    const pdfUrl = pdfLink != null ? (((pdfLink as Record<string, unknown>)["@_href"] as string) ?? null) : null;

    // arXiv-specific fields (namespace: arxiv:)
    const doi = textOf(e["arxiv:doi"]).trim() || null;
    const journalRef = textOf(e["arxiv:journal_ref"]).trim() || null;
    const comment = textOf(e["arxiv:comment"]).trim() || null;

    // Primary category
    const primaryCat = e["arxiv:primary_category"];
    const primaryCategory =
      primaryCat != null && typeof primaryCat === "object"
        ? (((primaryCat as Record<string, unknown>)["@_term"] as string) ?? null)
        : null;

    // Extract arxivId from the full URL
    const arxivId = id.replace("http://arxiv.org/abs/", "").replace("https://arxiv.org/abs/", "").replace(/v\d+$/, "");

    entries.push({
      arxivId,
      title,
      summary,
      authors,
      published,
      pdfUrl,
      doi,
      journalRef,
      primaryCategory,
      comment,
    });
  }

  return entries;
}

function asArray(val: unknown): unknown[] {
  if (val == null) return [];
  return Array.isArray(val) ? val : [val];
}

// ─── Normalizer ───

/** Convert arXiv Atom entry to NormalizedPaper */
export function normalizeArxivEntry(p: ArxivEntry): NormalizedPaper {
  const doi = p.doi ?? (p.arxivId != null ? `10.48550/arXiv.${p.arxivId}` : null);
  const landingPageUrl =
    p.arxivId != null
      ? `https://ar5iv.labs.arxiv.org/html/${p.arxivId}`
      : doi != null
        ? `https://doi.org/${doi}`
        : null;
  return {
    doi,
    title: p.title ?? "Untitled",
    authors: p.authors ?? [],
    year: parseYear(p.published),
    citationCount: null,
    isRetracted: retractedByTitle(p.title),
    pdfUrl: p.pdfUrl ?? null,
    landingPageUrl,
    publisherDomain: urlHostname(landingPageUrl),
    journal: p.journalRef ?? null,
    abstract: cleanAbstractText(p.summary),
    arxivId: p.arxivId,
    paperType: "preprint",
    primaryCategory: p.primaryCategory,
  };
}

export const adapter: SearchAdapter<"arxiv"> = {
  async search(_config, _plan, plain, limit, signal) {
    return (await searchArxiv(plain, limit, signal)).map(normalizeArxivEntry);
  },
  async searchPlan(_config, plan, limit, _options, signal) {
    const results = await cascadeSearch(
      buildArxivQueries(plan),
      (query) => searchArxiv(query, limit, signal),
      limit,
      (r) => r.arxivId,
    );
    return results.map(normalizeArxivEntry);
  },
};
