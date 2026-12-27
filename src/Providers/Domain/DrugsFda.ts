import { BadRequestError, NotFoundError, ProviderError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { pageOffset, searchCursor, recordFromSections } from "./DatabaseShared";
import {
  isJsonObject,
  jsonSection,
  pickKeys,
  remainingKeySections,
  renderJson,
} from "@/Lib/Evidence/DatabaseRecordText";
import { queryDrugsFda } from "@/Providers/Clients/DrugsFda";

const CONTEXT =
  "U.S. Drugs@FDA application and product records. Read submission type/status/date, product marketing status and linked approval documents. A supplement approval date is not the original approval date; discontinued does not by itself mean withdrawal for safety. Coverage differs from CBER biological-product registers. No result does not prove lack of approval. FDA SPL and NDC listing alone are not approval evidence.";
const publicUrl = (id: string) =>
  "https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=" +
  id.replace(/^(NDA|ANDA|BLA)/u, "");
/** One application lists a product per strength; the title names each brand once. */
function brandNames(products: Array<{ brand_name: string }> | undefined): string {
  return [...new Set((products ?? []).map((x) => x.brand_name))].join(" / ");
}

export async function searchDrugsFda(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const offset = pageOffset(p);
  if (offset > 25000) throw new BadRequestError("openFDA skip limit reached; narrow the query.");
  const term = JSON.stringify(p.query),
    exact = /^(?:NDA|ANDA|BLA)\d{6}$/iu.test(p.query);
  const search = exact
    ? "application_number:" + JSON.stringify(p.query.toUpperCase())
    : `(products.brand_name:${term} OR products.active_ingredients.name:${term} OR sponsor_name:${term})`;
  const { url, response } = await queryDrugsFda(search, offset, p.pageSize, signal);
  const rows = response?.results ?? [],
    total = response?.meta.results.total ?? 0;
  return {
    source: "drugsfda",
    query: p.query,
    sourceUrl: url,
    total,
    items: rows.map((r) => ({
      id: r.application_number,
      title: r.application_number + " — " + brandNames(r.products),
      url: publicUrl(r.application_number),
      description:
        r.sponsor_name + "; " + (r.products ?? []).map((x) => x.marketing_status ?? "status not supplied").join(" / "),
    })),
    nextCursor: searchCursor(p, offset + rows.length < total ? String(offset + rows.length) : null),
    coverage: CONTEXT,
  };
}
export async function readDrugsFda(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  if (!/^(?:NDA|ANDA|BLA)\d{6}$/u.test(id))
    throw new BadRequestError("Use the exact NDA/ANDA/BLA application ID from search.");
  const { url, response } = await queryDrugsFda("application_number:" + JSON.stringify(id), 0, 2, signal);
  if (response == null) throw new NotFoundError("Drugs@FDA application not found.");
  const record = response.results[0];
  if (response.results.length !== 1 || record?.application_number !== id)
    throw new ProviderError("Drugs@FDA application identity mismatch.", "drugsfda", false);
  return recordFromSections(
    {
      source: "drugsfda",
      id,
      title: id + " — " + brandNames(record.products),
      url: publicUrl(id),
      sourceUrl: url,
      version: response.meta.last_updated ?? null,
      taxonId: 9606,
      coverage:
        CONTEXT +
        " Full application JSON including submissions/products and linked document metadata; linked PDF text is not fetched.",
    },
    record,
    drugsFdaSections(record),
    ["application", "products", "original_approval"],
  );
}

const PLACED = ["products", "submissions", "openfda"];
/** The original approval apart from the supplements that followed it, both in upstream order. */
function drugsFdaSections(raw: DatabaseRecord["raw"]): DatabaseRecord["sections"] {
  if (!isJsonObject(raw)) return [{ id: "record", title: "Record", text: renderJson(raw) }];
  const submissions = (Array.isArray(raw["submissions"]) ? raw["submissions"] : []).filter(isJsonObject);
  const isOriginal = (submission: (typeof submissions)[number]) => submission["submission_type"] === "ORIG";
  return [
    jsonSection(
      "application",
      "Application",
      pickKeys(
        raw,
        Object.keys(raw).filter((key) => !PLACED.includes(key)),
      ),
    ),
    jsonSection("products", "Products", raw["products"] ?? null),
    // Titles carry the counts: a reader of one section must not take it for the whole submission list.
    jsonSection(
      "original_approval",
      `Original approval (${submissions.filter(isOriginal).length} of ${submissions.length} submissions)`,
      submissions.filter(isOriginal),
    ),
    jsonSection(
      "supplements",
      `Supplements and other submissions (${submissions.filter((x) => !isOriginal(x)).length} of ${submissions.length}; the original approval is in original_approval)`,
      submissions.filter((x) => !isOriginal(x)),
    ),
    jsonSection("openfda", "openFDA identifiers", raw["openfda"] ?? null),
    ...remainingKeySections(raw, [...Object.keys(raw).filter((key) => !PLACED.includes(key)), ...PLACED]),
  ].filter((section) => section != null);
}

/** Coverage and query inputs for the database guide. */
export const drugsFdaGuide =
  "drugsfda: U.S. approval/application records by drug, ingredient, sponsor or exact NDA/ANDA/BLA number; read returned application ID. Distinguish original approval, supplements and current product marketing status. FDA SPL and NDC listing alone do not establish approval.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const drugsFdaExamples: readonly DatabaseExample[] = [
  { query: "semaglutide", id: "NDA209637" },
  { query: "aripiprazole", id: "NDA021436" },
];
