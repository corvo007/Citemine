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
import { regulatoryText, regulatoryOffset, regulatoryCursor, matchesRegulatoryQuery } from "./RegulatoryData";
const EN_REVIEW_INDEX_URL =
  "https://www.pmda.go.jp/english/review-services/reviews/approved-information/drugs/0001.html";
const CONTEXT =
  "PMDA official document. Confirm product, indication, approval date and document type. A regulatory review and its cited trials are overlapping evidence.";
const EN_INDEX_COVERAGE =
  " Keyword search covers PMDA's published English Review Reports index (~450+ selected new drugs), NOT the entire Japanese PMDA drug registry. Zero hits does NOT establish that a drug is unapproved in Japan; for drugs outside this index, supply an official https://www.pmda.go.jp/drugs/.../navi.html landing URL if obtained from a source, or disclose the PMDA coverage boundary.";
/** Text of a local PDF, page by page: the registry hands PMDA the local extractor, so a database provider does not import an OCR provider. */
export type ExtractPdfText = (path: string, signal?: AbortSignal) => Promise<ContentRegion[]>;
function isAllowedPmdaPath(pathname: string): boolean {
  return pathname.startsWith("/drugs/") || /^\/files\/\d+\.pdf$/u.test(pathname);
}
function officialUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new BadRequestError(
      "PMDA requires a drug/brand keyword or an official https://www.pmda.go.jp/drugs/... or /files/<id>.pdf URL.",
    );
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "www.pmda.go.jp" ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    !isAllowedPmdaPath(url.pathname)
  )
    throw new BadRequestError("Only official PMDA /drugs/ or /files/<id>.pdf URLs are supported.");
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
interface PmdaIndexRow {
  brandName: string;
  nonProprietaryName: string;
  approvedIn: string;
  englishPdfs: Array<{ url: string; label: string }>;
  japanesePdfs: Array<{ url: string; label: string }>;
}

function cleanText(el: Element | null | undefined): string {
  return el?.textContent?.replace(/\s+/gu, " ").trim() ?? "";
}

function extractPmdaLinks(cell: Element | undefined, baseUrl: URL): Array<{ url: string; label: string }> {
  if (cell == null) return [];
  const out: Array<{ url: string; label: string }> = [];
  for (const link of cell.querySelectorAll("a[href]")) {
    const rawHref = link.getAttribute("href")?.trim();
    if (rawHref == null || rawHref.length === 0) continue;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, baseUrl);
    } catch {
      continue;
    }
    if (
      resolved.protocol !== "https:" ||
      resolved.hostname !== "www.pmda.go.jp" ||
      !isAllowedPmdaPath(resolved.pathname)
    )
      continue;
    if (!resolved.pathname.endsWith(".pdf")) continue;
    out.push({ url: resolved.href, label: cleanText(link) || (resolved.pathname.split("/").at(-1) ?? resolved.href) });
  }
  return out;
}

function parseEnglishReviewIndex(html: string): PmdaIndexRow[] {
  const { document } = parseHTML(html);
  const baseUrl = new URL(EN_REVIEW_INDEX_URL);
  const rows: PmdaIndexRow[] = [];
  for (const tr of document.querySelectorAll("table tr")) {
    const cells = Array.from(tr.querySelectorAll("td"));
    if (cells.length < 5) continue;
    const englishPdfs = extractPmdaLinks(cells[3], baseUrl);
    const japanesePdfs = extractPmdaLinks(cells[4], baseUrl);
    if (englishPdfs.length === 0 && japanesePdfs.length === 0) continue;
    rows.push({
      brandName: cleanText(cells[0]),
      nonProprietaryName: cleanText(cells[1]),
      approvedIn: cleanText(cells[2]),
      englishPdfs,
      japanesePdfs,
    });
  }
  return rows;
}

export async function searchPmda(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const trimmed = p.query.trim();
  if (/^https?:\/\//iu.test(trimmed)) {
    const url = officialUrl(trimmed);
    if (url.pathname.endsWith(".pdf")) {
      const filename = url.pathname.split("/").at(-1) ?? url.href;
      return {
        source: "pmda",
        query: p.query,
        sourceUrl: url.href,
        total: 1,
        items: [
          {
            id: url.href,
            title: filename,
            url: url.href,
            description: "PMDA PDF document; read with get_database_record.",
          },
        ],
        nextCursor: null,
        coverage: CONTEXT + " Direct PMDA PDF URL; pass this id to get_database_record to extract text.",
      };
    }
    const document = await readPage(url, signal);
    const byUrl = new Map<string, { id: string; title: string; url: string }>();
    for (const link of document.querySelectorAll("a")) {
      const target = Array.from(link.attributes).find((a) => a.name.toLowerCase() === "href")?.value;
      if (target == null) continue;
      const href = new URL(target.trim(), url);
      if (href.hostname !== "www.pmda.go.jp" || !isAllowedPmdaPath(href.pathname) || !href.pathname.endsWith(".pdf"))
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

  const snapshot = await regulatoryText(EN_REVIEW_INDEX_URL, signal, { html: true });
  const offset = regulatoryOffset(p, snapshot.version);
  const rows = parseEnglishReviewIndex(snapshot.text).filter((row) =>
    matchesRegulatoryQuery(trimmed, [row.brandName, row.nonProprietaryName, row.approvedIn].join(" ")),
  );
  const byUrl = new Map<string, { id: string; title: string; url: string; description: string }>();
  for (const row of rows) {
    const substance =
      row.nonProprietaryName.length > 0 && row.nonProprietaryName !== "-"
        ? row.nonProprietaryName
        : "substance not listed";
    for (const pdf of row.englishPdfs) {
      byUrl.set(pdf.url, {
        id: pdf.url,
        title: `${row.brandName} — Review Report (EN)`,
        url: pdf.url,
        description: `${substance}; Approved ${row.approvedIn}; ${pdf.label}`,
      });
    }
    for (const pdf of row.japanesePdfs) {
      byUrl.set(pdf.url, {
        id: pdf.url,
        title: `${row.brandName} — Review Report (JP)`,
        url: pdf.url,
        description: `${substance}; Approved ${row.approvedIn}; ${pdf.label}`,
      });
    }
  }
  const hits = [...byUrl.values()];
  return {
    source: "pmda",
    query: p.query,
    sourceUrl: EN_REVIEW_INDEX_URL,
    total: hits.length,
    items: hits.slice(offset, offset + p.pageSize),
    nextCursor: regulatoryCursor(p, snapshot.version, offset + p.pageSize, hits.length),
    coverage:
      CONTEXT + EN_INDEX_COVERAGE + ` Index downloaded ${snapshot.fetchedAt}; content version ${snapshot.version}.`,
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
  "pmda: Japanese product review/approval documents. Keyword search (drug/brand name) queries PMDA's published English Review Reports index (~450+ selected new drugs; 0 hits does NOT establish non-approval in Japan) and returns English/Japanese review PDF URLs; an official product landing URL (https://www.pmda.go.jp/drugs/.../navi.html) discovers all PDFs on that page; read returned PDF URL or landing page with get_database_record. Never fabricate a PMDA URL. Inspect indication, population, dates and document type.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const pmdaExamples: readonly DatabaseExample[] = [
  {
    query: "semaglutide",
    id: "https://www.pmda.go.jp/files/000265142.pdf",
  },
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
