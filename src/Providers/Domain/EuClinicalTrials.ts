import { z } from "zod";
import { parseHTML } from "linkedom";
import { BadRequestError, NotFoundError, ProviderError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { databaseFetch, recordFromSections, searchToken, searchCursor } from "./DatabaseShared";

const BASE = "https://www.clinicaltrialsregister.eu";
const CONTEXT =
  "Legacy EU Clinical Trials Register / EudraCT public records. Country protocols and the results record may describe the same trial. Search CTIS as well for trials under the newer EU regulation. Registration or trial authorisation is not marketing approval or proof of efficacy.";
async function html(url: string, signal?: AbortSignal) {
  const response = await databaseFetch(url, signal, { html: true });
  return parseHTML(await response.text()).document;
}
export async function searchEuTrials(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const token = searchToken(p);
  let position = { page: 1, offset: 0 };
  if (token != null) {
    try {
      position = z
        .object({ page: z.number().int().positive(), offset: z.number().int().nonnegative() })
        .parse(JSON.parse(token));
    } catch {
      throw new BadRequestError("Invalid EUCTR page cursor.");
    }
  }
  const url = BASE + "/ctr-search/search?" + new URLSearchParams({ query: p.query, page: String(position.page) });
  const doc = await html(url, signal);
  const totalText =
    doc.body.textContent.match(/([\d,]+)\s+result\(s\) found/u)?.[1] ??
    ([...doc.querySelectorAll("strong")].some(
      (el) => el.textContent.trim() === "Query did not match any clinical trials.",
    )
      ? "0"
      : undefined);
  if (totalText == null)
    throw new ProviderError("EU trial search layout changed or returned a challenge.", "euctr", false);
  const total = Number(totalText.replaceAll(",", ""));
  const records = [...doc.querySelectorAll("table.result")].map((table) => {
    const link = [...table.querySelectorAll("a[href]")].find((a) =>
      /\/ctr-search\/trial\/\d{4}-\d{6}-\d{2}\/(?:[A-Z]{2}|results)$/u.test(a.getAttribute("href") ?? ""),
    );
    const href = link?.getAttribute("href");
    if (href == null) throw new ProviderError("EU trial result lacks a protocol/results link.", "euctr", false);
    const titleCell = [...table.querySelectorAll("td")].find(
      (td) => td.querySelector(".label")?.textContent.trim() === "Full Title:",
    );
    const title = titleCell?.textContent.replace(/^\s*Full Title:\s*/u, "").trim();
    return {
      id: href.split("/trial/")[1] ?? "",
      title: title ?? href,
      url: BASE + href,
      description: table.textContent.replace(/\s+/gu, " ").trim(),
    };
  });
  if (total > 0 && records.length === 0)
    throw new ProviderError("EU trial search lost its result rows.", "euctr", false);
  const items = records.slice(position.offset, position.offset + p.pageSize),
    end = position.offset + items.length;
  const hasNext = [...doc.querySelectorAll("a[href]")].some((a) => {
    const href = a.getAttribute("href") ?? "";
    // EUCTR renders query-suffix links ("&page=2") and rewrites them in its page script.
    const params = href.startsWith("&") ? new URLSearchParams(href.slice(1)) : new URL(href, url).searchParams;
    return params.get("page") === String(position.page + 1);
  });
  const next =
    end < records.length
      ? { page: position.page, offset: end }
      : hasNext
        ? { page: position.page + 1, offset: 0 }
        : null;
  return {
    source: "euctr",
    query: p.query,
    sourceUrl: url,
    total,
    items,
    nextCursor: searchCursor(p, next == null ? null : JSON.stringify(next)),
    coverage:
      CONTEXT +
      " Search returns one protocol/results entry per trial; detail links expose other countries and results when published.",
  };
}

export async function readEuTrial(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  const parts = id.match(/^(\d{4}-\d{6}-\d{2})\/([A-Z]{2}|results)$/u);
  if (parts == null) throw new BadRequestError("Use EUCTR trial/country or trial/results ID, e.g. 2008-004751-30/FI.");
  const url = BASE + "/ctr-search/trial/" + id,
    doc = await html(url, signal);
  const content = doc.querySelector("#content");
  if (content == null || !content.textContent.includes(parts[1] ?? id))
    throw new NotFoundError("EU trial detail not found or identity absent.");
  for (const el of content.querySelectorAll("script,style,form")) el.remove();
  const tables = [...content.querySelectorAll("table.section.content, table.section.summary")];
  const result = content.querySelector("#resultContent");
  const sections = (result == null ? tables : [result]).map((el, index) => ({
    id: el.id || "section-" + index,
    title: el.querySelector("th,h1,h2")?.textContent.trim() ?? (el.id || "Summary"),
    text: sectionText(el),
  }));
  if (sections.length === 0)
    throw new ProviderError("EU trial detail contained no protocol/results sections.", "euctr", false);
  const links = [...content.querySelectorAll("a[href]")]
    .map((a) => ({ title: a.textContent.trim(), url: new URL(a.getAttribute("href") ?? "", url).href }))
    .filter((a) => a.url.startsWith("https://") || a.url.startsWith("http://"));
  const raw = {
    eudractNumber: z.string().parse(parts[1]),
    countryOrResults: z.string().parse(parts[2]),
    sections,
    links,
  };
  // Protocol pages carry the trial title in row A.3; their <title> is only the site name.
  const titleCell = [...content.querySelectorAll("td.second")].find(
    (td) => td.textContent.trim() === "Full title of the trial",
  )?.nextElementSibling;
  const fullTitle = (titleCell?.querySelector("td") ?? titleCell)?.textContent.replace(/\s+/gu, " ").trim();
  const title =
    fullTitle != null && fullTitle.length > 0
      ? fullTitle
      : (doc.querySelector("title")?.textContent.replace(/\s+/gu, " ").trim() ?? id);
  return recordFromSections(
    {
      source: "euctr",
      id,
      title,
      url,
      sourceUrl: url,
      version: null,
      taxonId: 9606,
      coverage:
        CONTEXT +
        " All text in the selected public protocol sections or results panel, plus links. Other country records and linked attachments require separate reads; HTML text extraction does not preserve table layout." +
        // A protocol page links its posted results; name the record to read for them.
        (parts[2] !== "results" && links.some((link) => link.url.endsWith("/" + parts[1] + "/results"))
          ? ` Posted results exist: read id ${parts[1]}/results.`
          : ""),
    },
    raw,
    [
      ...sections,
      ...(links.length === 0
        ? []
        : [{ id: "links", title: "Links", text: links.map((link) => `${link.title}: ${link.url}`).join("\n") }]),
    ],
    sections.filter((section) => EUCTR_CORE.test(section.id)).map((section) => section.id),
  );
}

/** Read by default on a protocol page: the summary, protocol information (A), general information (E), end of trial (P). A results panel has no core: it is read whole. */
const EUCTR_CORE = /^(section-0|section-a|section-e|section-p)$/u;
/**
 * A section's text. A protocol section is one table: one line per row, its cells joined by " | "
 * (the register puts item number, label and value in separate cells); rows of nested tables are
 * already in their outer row's last cell. Other panels: one line per non-empty text line.
 */
function sectionText(el: Element): string {
  const rows =
    el.tagName === "TABLE" ? [...el.querySelectorAll("tr")].filter((row) => row.closest("table") === el) : [];
  const lines =
    rows.length > 0
      ? rows.map((row) =>
          [...row.children]
            .map((cell) => cell.textContent.replace(/\s+/gu, " ").trim())
            .filter((cell) => cell.length > 0)
            .join(" | "),
        )
      : el.textContent.split("\n").map((line) => line.replace(/[\t ]+/gu, " ").trim());
  return lines.filter((line) => line.length > 0).join("\n");
}

/** Coverage and query inputs for the database guide. */
export const euctrGuide =
  "euctr: legacy EU trial register free-text search, then returned trial/country ID or trial/results. Native pages contain up to 20 trials, so pageSize above 20 can return fewer items with nextCursor. Search both ctis and euctr; match cross-registration IDs before counting independent trials.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const euctrExamples: readonly DatabaseExample[] = [
  { query: "semaglutide", id: "2017-003473-34/SE" },
  { query: "semaglutide", id: "2017-003473-34/results" },
];
