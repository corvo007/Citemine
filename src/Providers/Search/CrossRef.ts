import { z } from "zod";
import { withRetry } from "@/Lib/Retry";
import { http } from "@/Lib/HttpClient";

const CrossRefWorkSchema = z
  .object({
    DOI: z.string(),
    title: z.array(z.string()),
    author: z.array(z.object({ given: z.string().optional(), family: z.string().optional() }).passthrough()).optional(),
    published: z.object({ "date-parts": z.array(z.array(z.number())) }).optional(),
    "is-referenced-by-count": z.number(),
    abstract: z.string().optional(),
    "container-title": z.array(z.string()).optional().default([]),
    link: z.array(z.object({ URL: z.string(), "content-type": z.string() }).passthrough()).optional(),
  })
  .passthrough();

/** CrossRef work result (simplified fields) */
export type CrossRefWork = z.infer<typeof CrossRefWorkSchema>;

const CrossRefSearchResponseSchema = z
  .object({
    message: z
      .object({
        items: z.array(CrossRefWorkSchema),
        "total-results": z.number(),
      })
      .passthrough(),
  })
  .passthrough();

const CR_BASE = "https://api.crossref.org/works";

/** Search CrossRef */
export async function searchCrossRef(query: string, limit: number = 20): Promise<CrossRefWork[]> {
  return withRetry(
    async () => {
      const params = new URLSearchParams({
        query,
        rows: String(limit),
        sort: "relevance",
        filter: "type:journal-article,type:proceedings-article,type:posted-content",
        select: "DOI,title,author,published,is-referenced-by-count,abstract,container-title,link",
      });

      const email = process.env["CONTACT_EMAIL"] ?? "dev@example.com";
      const response = await http.fetch(`${CR_BASE}?${params.toString()}`, {
        headers: { "User-Agent": `citemine/1.0 (mailto:${email})` },
        timeout: 15_000,
      });

      if (!response.ok) {
        throw new Error(`CrossRef API error: ${response.status} ${await response.text()}`);
      }

      const data = CrossRefSearchResponseSchema.parse(await response.json());
      return data.message.items;
    },
    {
      label: "CrossRef search",
      attempts: 2,
      baseDelayMs: 2000,
      shouldRetry: (err) => !(err instanceof Error && err.name === "AbortError"),
    },
  );
}
