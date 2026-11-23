import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { BadRequestError, ProviderError } from "@/Lib/Errors/ApiError";
import type { ContentRegion } from "@/Types/Retrieval";
import {
  databaseRecordSchema,
  type DatabaseSearch,
  type DatabasePage,
  type DatabaseRecord,
  type DatabaseExample,
} from "@/Types/Database";
import { databaseFetch, pageOffset, searchCursor } from "./DatabaseShared";
const CONTEXT =
  "PMDA official document. Confirm product, indication, approval date and document type. A regulatory review and its cited trials are overlapping evidence.";
/** Text of a local PDF, page by page: the registry hands PMDA the local extractor, so a database provider does not import an OCR provider. */
export type ExtractPdfText = (path: string, signal?: AbortSignal) => Promise<ContentRegion[]>;
function officialUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new BadRequestError(
      "PMDA requires an official https://www.pmda.go.jp/drugs/... product page or document URL.",
    );
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "www.pmda.go.jp" ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    !url.pathname.startsWith("/drugs/")
  )
    throw new BadRequestError("Only official PMDA /drugs/ URLs are supported.");
  return url;
}
async function readPage(url: URL, signal?: AbortSignal) {
  const response = await databaseFetch(url.href, signal, { html: true });
  officialUrl(response.url || url.href);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const encoding =
    bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8";
  const { document } = parseHTML(new TextDecoder(encoding).decode(bytes));
  return document;
}
export async function searchPmda(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const url = officialUrl(p.query);
  if (url.pathname.endsWith(".pdf"))
    throw new BadRequestError("Use get_database_record for a PDF; discovery requires its PMDA product landing page.");
  const document = await readPage(url, signal);
  const byUrl = new Map<string, { id: string; title: string; url: string }>();
  for (const link of document.querySelectorAll("a")) {
    const target = Array.from(link.attributes).find((a) => a.name.toLowerCase() === "href")?.value;
    if (target == null) continue;
    const href = new URL(target.trim(), url);
    if (href.hostname !== "www.pmda.go.jp" || !href.pathname.startsWith("/drugs/") || !href.pathname.endsWith(".pdf"))
      continue;
    const text = link.textContent?.replace(/\s+/gu, " ").trim() ?? "";
    const title = linkContext(link) ?? (text.length > 0 ? text : (href.pathname.split("/").at(-1) ?? href.href));
    byUrl.set(href.href, { id: href.href, title, url: href.href });
  }
  const hits = [...byUrl.values()],
    offset = pageOffset(p);
  return {
    source: "pmda",
    query: p.query,
    sourceUrl: url.href,
    total: hits.length,
    items: hits.slice(offset, offset + p.pageSize),
    nextCursor: searchCursor(p, offset + p.pageSize < hits.length ? String(offset + p.pageSize) : null),
    coverage:
      CONTEXT +
      " Targeted document discovery within the supplied product landing page; no claim of full-site drug-name search.",
  };
}
export async function readPmda(id: string, extractPdf: ExtractPdfText, signal?: AbortSignal): Promise<DatabaseRecord> {
  const url = officialUrl(id);
  if (!url.pathname.endsWith(".pdf")) {
    const document = await readPage(url, signal);
    for (const el of document.querySelectorAll("script,style,nav")) el.remove();
    const text = document.body.textContent.trim();
    const title = document.querySelector("title")?.textContent ?? id;
    return databaseRecordSchema.parse({
      source: "pmda",
      id,
      title,
      url: id,
      sourceUrl: id,
      accessedAt: new Date().toISOString(),
      version: null,
      taxonId: null,
      coverage: CONTEXT + " Product landing-page text; follow PDF links for the review itself.",
      raw: { text },
      sections: [{ id: "page", title, text }],
      coreSections: ["page"],
    });
  }
  const response = await databaseFetch(id, signal);
  officialUrl(response.url || id);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.subarray(0, 1024).includes(Buffer.from("%PDF-")))
    throw new ProviderError("PMDA returned non-PDF content.", "pmda", false);
  const dir = await mkdtemp(join(tmpdir(), "citemine-pmda-"));
  try {
    signal?.throwIfAborted();
    const path = join(dir, "document.pdf");
    await writeFile(path, bytes);
    const regions = await extractPdf(path, signal);
    const regionSections = regions.flatMap((r, index) =>
      r.content.trim() ? [{ id: "region-" + index, title: "Page " + (r.pageNum + 1), text: r.content }] : [],
    );
    if (regionSections.length === 0) throw new ProviderError("PMDA PDF has no extracted text.", "pmda", false);
    // One section per page, its regions in reading order; the first two pages (review result and
    // approval conditions in a review report) are read by default.
    const pages = [...new Set(regionSections.map((r) => r.title))];
    const sections = pages.map((page) => ({
      id: page.toLowerCase().replace(" ", "-"),
      title: page,
      text: regionSections
        .filter((r) => r.title === page)
        .map((r) => r.text)
        .join("\n"),
    }));
    return databaseRecordSchema.parse({
      source: "pmda",
      id,
      title: sections[0]?.text.slice(0, 160) ?? url.pathname,
      url: id,
      sourceUrl: id,
      accessedAt: new Date().toISOString(),
      version: null,
      taxonId: null,
      coverage:
        CONTEXT + " PDF text extraction; inspect the linked PDF for figures/tables and layout-dependent claims.",
      sections,
      coreSections: sections.slice(0, 2).map((section) => section.id),
      raw: { regions: regions.flatMap((r) => (r.content.trim() ? [{ page: r.pageNum + 1, text: r.content }] : [])) },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Coverage and query inputs for the database guide. */
export const pmdaGuide =
  "pmda: Japanese product review/approval documents. A targeted official product landing URL (https://www.pmda.go.jp/drugs/.../navi.html) discovers PDFs; read returned PDF URL or landing page. No general drug-name search. Obtain the official landing URL from an available web search/browser tool or a supplied source; do not fabricate it. Inspect indication, population, dates and document type.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const pmdaExamples: readonly DatabaseExample[] = [
  {
    query: "https://www.pmda.go.jp/drugs/2020/P20200410001/navi.html",
    id: "https://www.pmda.go.jp/drugs/2020/P20200410001/navi.html",
  },
  {
    query: "https://www.pmda.go.jp/drugs/2020/P20200410001/navi.html",
    id: "https://www.pmda.go.jp/drugs/2020/P20200410001/370738000_5130108021353_A100_2.pdf",
  },
];

/**
 * A landing-page link titled by its table: the row's product name and the column it sits in, e.g.
 * "ステボロニン点滴静注バッグ9000mg/300mL — 審査報告書 (表示1)"; null outside a table row.
 */
function linkContext(link: Element): string | null {
  const cell = link.closest("td"),
    row = cell?.closest("tr"),
    table = row?.closest("table");
  if (cell == null || row == null || table == null) return null;
  const clean = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/gu, " ").trim() ?? "";
  const column = clean(table.querySelectorAll("th")[[...row.children].indexOf(cell)]);
  const product = clean(row.querySelector("td"));
  if (column.length === 0 || product.length === 0) return null;
  return `${product} — ${column} (${clean(link)})`;
}
