/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/// <reference lib="dom.asynciterable" />
import { parseHTML } from "linkedom";
import { z } from "zod";
import { BadRequestError, ProviderError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import {
  databaseRecordSchema,
  type DatabaseSearch,
  type DatabasePage,
  type DatabaseRecord,
  type DatabaseExample,
} from "@/Types/Database";
import { databaseFetch, searchCursor, searchToken } from "./DatabaseShared";

const BASE = "https://jrct.mhlw.go.jp";
const PORTAL_BASE = "https://rctportal.mhlw.go.jp";
const COVERAGE =
  "jRCT public registry record. Registration/planned outcomes do not establish efficacy. Publications describing the same trial are not independent study replication.";
const PORTAL_COVERAGE =
  " Retrieved via MHLW NIPH Clinical Trials Search portal (rctportal.mhlw.go.jp) because jrct.mhlw.go.jp returned HTTP 503.";
const JRCT_503_SEARCH_MESSAGE =
  "jRCT (jrct.mhlw.go.jp) free-text search is temporarily offline (HTTP 503 service suspension). Do not retry free-text jRCT searches in this run; report the jRCT outage as a coverage gap. Known exact jRCT registration IDs can still be read via get_database_record (MHLW NIPH portal fallback), and ClinicalTrials.gov may hold supplemental Japanese-site records.";

function isHttp503ProviderError(error: unknown): boolean {
  return error instanceof ProviderError && error.message.includes("HTTP 503");
}
const positionSchema = z.object({ page: z.number().int().positive(), skip: z.number().int().nonnegative() });
function clean(text: string | null): string {
  return (text ?? "").replace(/\s+/gu, " ").trim();
}

export async function searchJrct(params: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  // The registry's free-text search does not match registration IDs; an exact ID is looked up directly.
  if (/^jRCT[a-z]?\d+$/u.test(params.query.trim())) {
    const record = await readJrct(params.query.trim(), signal);
    return {
      source: "jrct",
      query: params.query,
      sourceUrl: record.url,
      items: [{ id: record.id, title: record.title, url: record.url, taxonId: 9606 }],
      total: 1,
      nextCursor: null,
      coverage: COVERAGE + " Exact registration ID: the record itself.",
    };
  }
  const token = searchToken(params);
  const position = token == null ? { page: 1, skip: 0 } : positionSchema.parse(JSON.parse(token));
  const url = new URL("/search", BASE);
  const fields = {
    searched: "1",
    page: String(position.page),
    rec: "1,2,3,4,5",
    dis_op: "0",
    free: params.query,
    free_op: "1",
  };
  for (const [k, v] of Object.entries(fields)) url.searchParams.set(k, v);
  let response: Awaited<ReturnType<typeof databaseFetch>>;
  try {
    response = await databaseFetch(url.href, signal, { html: true });
  } catch (error) {
    if (isHttp503ProviderError(error)) {
      log.warn({ query: params.query }, "jrct.mhlw.go.jp free-text search returned HTTP 503 (service offline)");
      throw new ProviderError(JRCT_503_SEARCH_MESSAGE, "jrct", false);
    }
    throw error;
  }
  const { document } = parseHTML(await response.text());
  const count = clean(document.querySelector(".alert-success")?.textContent ?? null).match(/([\d,]+)件/u);
  const table = document.querySelector("table.table-search");
  if (table == null && count == null)
    throw new ProviderError("jRCT search page layout was not recognized.", "jrct", false);
  const rows = Array.from(document.querySelectorAll("table.table-search tbody tr")).flatMap((row) => {
    const cells = Array.from(row.querySelectorAll("td")).map((td) => clean(td.textContent));
    const id = cells[0];
    if (id == null || !/^jRCT[a-z]?\d+$/iu.test(id)) return [];
    return [
      {
        id,
        title: cells[1] ?? id,
        url: BASE + "/latest-detail/" + id,
        description: cells.slice(2, 5).join(" | "),
        taxonId: 9606,
      },
    ];
  });
  const items = rows.slice(position.skip, position.skip + params.pageSize);
  const nextSkip = position.skip + items.length;
  const morePages = Array.from(document.querySelectorAll(".pagination a")).some((a) => {
    const n = Number(clean(a.textContent));
    return Number.isInteger(n) && n > position.page;
  });
  const next =
    nextSkip < rows.length
      ? { page: position.page, skip: nextSkip }
      : morePages
        ? { page: position.page + 1, skip: 0 }
        : null;
  return {
    source: "jrct",
    query: params.query,
    sourceUrl: url.href,
    items,
    total: count == null ? null : Number(count[1]?.replaceAll(",", "")),
    nextCursor: searchCursor(params, next == null ? null : JSON.stringify(next)),
    coverage: COVERAGE + " Search titles may be abbreviated by jRCT; read the selected ID for full details.",
  };
}

async function readJrctFromPortal(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  const url = `${PORTAL_BASE}/en/detail?trial_id=${encodeURIComponent(id)}`;
  const response = await databaseFetch(url, signal, { html: true });
  const { document } = parseHTML(await response.text());
  const title = clean(document.querySelector("h2")?.textContent ?? null);
  if (title.length === 0 || !document.body.textContent.includes(id)) {
    throw new ProviderError(
      "MHLW NIPH portal detail identity/title was not recognized; refusing an incomplete record.",
      "jrct",
      false,
    );
  }
  let heading = "Basic Information";
  const fields: Array<{ name: string; value: string; heading: string }> = [];
  for (const el of document.querySelectorAll("h3, h4, table tr")) {
    if (el.tagName === "H3" || el.tagName === "H4") {
      const text = clean(el.textContent);
      if (text.length > 0) heading = text;
      continue;
    }
    const headers = Array.from(el.children)
      .filter((cell) => cell.tagName === "TH")
      .map((cell) => clean(cell.textContent));
    const values = Array.from(el.children)
      .filter((cell) => cell.tagName === "TD")
      .map((cell) => clean(cell.textContent));
    const name = headers.join(" / ");
    const value = values.join(" | ");
    if (name.length > 0 && value.length > 0) fields.push({ name, value, heading });
  }
  if (!fields.some((f) => f.value.includes(id))) {
    fields.unshift({ name: "Registration ID", value: id, heading: "Basic Information" });
  }
  const links = Array.from(document.querySelectorAll("table a[href]")).flatMap((a) => {
    const href = a.getAttribute("href");
    if (href == null || href.trim().length === 0) return [];
    let resolved: URL;
    try {
      resolved = new URL(href, url);
    } catch {
      return [];
    }
    if (!/^https?:/u.test(resolved.protocol)) return [];
    return [{ title: clean(a.textContent) || resolved.href, url: resolved.href }];
  });
  const sections = jrctSections(fields, links);
  const coreSections = sections.filter((section) => PORTAL_CORE.test(section.title)).map((section) => section.id);
  return databaseRecordSchema.parse({
    source: "jrct",
    id,
    title,
    url,
    sourceUrl: url,
    accessedAt: new Date().toISOString(),
    version: fields.find((f) => /last\s+update|date\s+of\s+registration/iu.test(f.name))?.value ?? null,
    taxonId: 9606,
    coverage: COVERAGE + PORTAL_COVERAGE,
    raw: { registrationId: id, fields, links },
    sections,
    coreSections: coreSections.length > 0 ? coreSections : sections.slice(0, 2).map((s) => s.id),
  });
}

export async function readJrct(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  if (!/^jRCT[a-z]?\d+$/u.test(id)) throw new BadRequestError("Use the exact jRCT registration ID returned by search.");
  const url = BASE + "/latest-detail/" + id;
  let response: Awaited<ReturnType<typeof databaseFetch>>;
  try {
    response = await databaseFetch(url, signal, { html: true });
  } catch (error) {
    if (isHttp503ProviderError(error) && signal?.aborted !== true) {
      log.warn({ id }, "jrct.mhlw.go.jp returned HTTP 503; falling back to rctportal.mhlw.go.jp");
      return readJrctFromPortal(id, signal);
    }
    throw error;
  }
  const { document } = parseHTML(await response.text());
  // Rows in page order, each under the h2 / h3 heading it appears beneath.
  let part = "",
    subpart = "";
  const fields = Array.from(document.querySelectorAll("h2, h3, table tr")).flatMap((el) => {
    if (el.tagName === "H2") [part, subpart] = [clean(el.textContent), ""];
    if (el.tagName === "H3") subpart = clean(el.textContent);
    if (el.tagName !== "TR") return [];
    const headers = Array.from(el.children)
      .filter((cell) => cell.tagName === "TH")
      .map((cell) => clean(cell.textContent));
    const values = Array.from(el.children)
      .filter((cell) => cell.tagName === "TD")
      .map((cell) => clean(cell.textContent));
    const name = headers.join(" / ");
    const heading = [part, subpart].filter((x) => x.length > 0).join(" / ");
    return name.length > 0 && values.length > 0 ? [{ name, value: values.join(" | "), heading }] : [];
  });
  const title = fields.find((f) => f.name === "研究名称")?.value;
  if (title == null || title.length === 0 || !document.body.textContent.includes(id)) {
    throw new ProviderError(
      "jRCT detail identity/title was not recognized; refusing an incomplete record.",
      "jrct",
      false,
    );
  }
  // 最終公表日 stays empty until the record is first updated.
  const publicationDate = (name: string): string | null => {
    const value = fields.find((f) => f.name === name)?.value;
    return value != null && value.length > 0 ? value : null;
  };
  const links = Array.from(document.querySelectorAll("table a[href]")).flatMap((a) => {
    const href = a.getAttribute("href");
    if (href == null || !/^https?:/u.test(new URL(href, url).protocol)) return [];
    return [{ title: clean(a.textContent), url: new URL(href, url).href }];
  });
  const sections = jrctSections(fields, links);
  return databaseRecordSchema.parse({
    source: "jrct",
    id,
    title,
    url,
    sourceUrl: url,
    accessedAt: new Date().toISOString(),
    version: publicationDate("最終公表日") ?? publicationDate("初回公表日"),
    taxonId: 9606,
    coverage: COVERAGE,
    raw: { registrationId: id, fields, links },
    sections,
    coreSections: sections
      .filter((section) => JRCT_CORE.test(section.title.split(" / ").at(-1) ?? ""))
      .map((section) => section.id),
  });
}

/**
 * Read by default, matched on a section's own (last) heading: the registration rows above the first
 * heading, administration, the trial's name, its purpose and content, and its progress.
 */
const JRCT_CORE = /^(Registration|管理的事項|（１）(試験等|研究)の名称|（１）.*の目的及び内容|（２）.*の進捗状況)$/u;
const PORTAL_CORE = /^(Basic Information|Outcome\(s\)|Registration)$/iu;
/** One section per page heading, each field written as `label: value`, then the links. */
function jrctSections(
  fields: Array<{ name: string; value: string; heading: string }>,
  links: Array<{ title: string; url: string }>,
): DatabaseRecord["sections"] {
  const headings = [...new Set(fields.map((f) => f.heading))];
  return [
    ...headings.map((heading, index) => ({
      id: "part-" + (index + 1),
      title: heading || "Registration",
      text: fields
        .filter((f) => f.heading === heading)
        .map((f) => `${f.name}: ${f.value || "(not reported)"}`)
        .join("\n"),
    })),
    ...(links.length === 0
      ? []
      : [
          {
            id: "links",
            title: "Registered document and publication links",
            text: links.map((link) => `${link.title}: ${link.url}`).join("\n"),
          },
        ]),
  ];
}

/** Coverage and query inputs for the database guide. */
export const jrctGuide =
  "jrct: Japanese clinical research registration, study design, interventions and recruitment status. Free-text official registry search, then exact jRCT ID (exact-ID reads automatically fall back to MHLW's NIPH portal rctportal.mhlw.go.jp if jrct.mhlw.go.jp is offline). Public HTML, all recruitment statuses; registration alone does not establish efficacy.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const jrctExamples: readonly DatabaseExample[] = [
  { query: "BNCT", id: "jRCT2051260030" },
  { query: "BNCT", id: "jRCTs051220019" },
];
