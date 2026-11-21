import { z } from "zod";
import { parseEach } from "@/Lib/ParseEach";
import type { S2Paper } from "@/Providers/Clients/SemanticScholar";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";

export const s2InternalResultSchema = z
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
      .transform((value) => value ?? null),
    venue: z
      .object({ text: z.string() })
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    journal: z
      .object({ name: z.string().optional() })
      .passthrough()
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    doiInfo: z
      .object({ doi: z.string(), doiUrl: z.string() })
      .passthrough()
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    citationStats: z.object({ numCitations: z.number() }).passthrough(),
    primaryPaperLink: z
      .object({ url: z.string(), linkType: z.string() })
      .passthrough()
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    alternatePaperLinks: z
      .array(z.object({ url: z.string(), linkType: z.string() }).passthrough())
      .optional()
      .default([]),
    isPdfVisible: z.boolean(),
    paperAbstract: z
      .object({ text: z.string() })
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    fieldsOfStudy: z.array(z.string()).optional().default([]),
  })
  .passthrough();

export type S2InternalResult = z.infer<typeof s2InternalResultSchema>;

const s2InternalEnvelopeSchema = z
  .object({
    totalResults: z.number(),
    results: z.array(z.unknown()),
  })
  .passthrough();

/** Internal search results, one malformed record skipped rather than the whole page. */
export function parseS2InternalResults(json: unknown): S2InternalResult[] {
  return parseEach(s2InternalResultSchema, s2InternalEnvelopeSchema.parse(json).results, "S2 internal search");
}

export function mapInternalResultToS2Paper(result: S2InternalResult): S2Paper {
  const pdfUrl = findPdfUrl(result);
  const year = result.year != null ? Number.parseInt(result.year.text, 10) : null;

  return {
    paperId: result.id,
    externalIds: result.doiInfo != null ? { DOI: result.doiInfo.doi } : null,
    title: result.title.text,
    authors: result.structuredAuthors.map((author) => ({
      name: [author.firstName, ...author.middleNames, author.lastName].filter(Boolean).join(" "),
    })),
    year: year != null && !Number.isNaN(year) ? year : null,
    citationCount: result.citationStats.numCitations,
    isOpenAccess: result.isPdfVisible,
    openAccessPdf: pdfUrl != null ? { url: pdfUrl } : null,
    abstract: cleanAbstractText(result.paperAbstract?.text),
    journal: result.journal?.name != null ? { name: result.journal.name } : null,
    isRetracted: false,
  };
}

function findPdfUrl(result: S2InternalResult): string | null {
  if (result.primaryPaperLink != null) {
    const url = result.primaryPaperLink.url;
    if (url.includes(".pdf") || url.includes("arxiv.org")) return url;
  }
  for (const link of result.alternatePaperLinks) {
    if (link.url.includes(".pdf") || link.url.includes("arxiv.org")) return link.url;
  }
  if (result.isPdfVisible && result.primaryPaperLink != null) return result.primaryPaperLink.url;
  return null;
}
