import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { formatBibtex, formatRis, isCitable } from "@/Lib/Paper/CitationFormats";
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
    // A record with nothing to identify it is an empty entry in the reference manager: leave it out, say so.
    const citable = papers.filter(isCitable);
    const payload: CitationExportResponse = {
      content: format === "ris" ? formatRis(citable) : formatBibtex(citable),
      count: citable.length,
      missing: ids.filter((id) => !found.has(id)),
      untitled: papers.filter((paper) => !isCitable(paper)).map((paper) => paper.paperId),
    };
    return c.json(payload);
  },
);
