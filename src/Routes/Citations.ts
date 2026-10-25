import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import { formatBibtex, formatRis } from "@/Lib/CitationFormats";
import { batchGetPaperMetadata } from "@/Services/Library/PaperRepository";
import { citationExportBodySchema, type CitationExportResponse } from "@/Types/Library";

export const citationsRoute = new Hono();

/** POST /api/papers/citations — RIS or BibTeX for the given papers, in the order given */
citationsRoute.post(
  "/",
  describeRoute({
    tags: ["Papers"],
    summary: "导出论文题录（RIS / BibTeX）",
    responses: { 200: { description: "文件内容、写入条数与库中没有的 id" } },
  }),
  zValidator("json", citationExportBodySchema),
  (c) => {
    const { paperIds, format } = c.req.valid("json");
    const ids = [...new Set(paperIds)];
    const found = batchGetPaperMetadata(ids);
    const papers = ids.flatMap((id) => found.get(id) ?? []);
    const payload: CitationExportResponse = {
      content: format === "ris" ? formatRis(papers) : formatBibtex(papers),
      count: papers.length,
      missing: ids.filter((id) => !found.has(id)),
    };
    return c.json(payload);
  },
);
