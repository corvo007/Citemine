import { z } from "zod";
import { BadRequestError, NotFoundError, ProviderError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord } from "@/Types/Database";
import { databaseJson, pageOffset, searchCursor, recordFromJson } from "./DatabaseShared";

const API = "https://api.fda.gov/drug/drugsfda.json";
const CONTEXT =
  "U.S. Drugs@FDA application and product records. Read submission type/status/date, product marketing status and linked approval documents. A supplement approval date is not the original approval date; discontinued does not by itself mean withdrawal for safety. Coverage differs from CBER biological-product registers. No result does not prove lack of approval. FDA SPL and NDC listing alone are not approval evidence.";
const applicationSchema = z
  .object({
    application_number: z.string(),
    sponsor_name: z.string(),
    products: z
      .array(z.object({ brand_name: z.string(), marketing_status: z.string().optional() }).catchall(z.json()))
      .optional(),
  })
  .catchall(z.json());
const responseSchema = z.object({
  meta: z.object({ last_updated: z.string().optional(), results: z.object({ total: z.number().int() }) }),
  results: z.array(applicationSchema),
});
const publicUrl = (id: string) =>
  "https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=" +
  id.replace(/^(NDA|ANDA|BLA)/u, "");
async function query(search: string, offset: number, size: number, signal?: AbortSignal) {
  const url =
    API +
    "?" +
    new URLSearchParams({ search, skip: String(offset), limit: String(size), sort: "application_number:asc" });
  try {
    return { url, response: responseSchema.parse(await databaseJson(url, signal)) };
  } catch (error) {
    if (error instanceof NotFoundError) return { url, response: null };
    throw error;
  }
}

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
  const { url, response } = await query(search, offset, p.pageSize, signal);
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
  const { url, response } = await query("application_number:" + JSON.stringify(id), 0, 2, signal);
  if (response == null) throw new NotFoundError("Drugs@FDA application not found.");
  const record = response.results[0];
  if (response.results.length !== 1 || record?.application_number !== id)
    throw new ProviderError("Drugs@FDA application identity mismatch.", "drugsfda", false);
  return recordFromJson(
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
  );
}

/** Application holders named by Drugs@FDA, in one request. Applications openFDA does not hold are absent. */
export async function getApplicationSponsors(
  applicationNumbers: string[],
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  if (applicationNumbers.length === 0) return new Map();
  // A space separates OR terms in openFDA search; URLSearchParams would encode a literal "+".
  const terms = applicationNumbers.map((number) => JSON.stringify(number)).join(" ");
  const { response } = await query(
    `application_number:(${terms})`,
    0,
    Math.min(applicationNumbers.length, 100),
    signal,
  );
  return new Map((response?.results ?? []).map((record) => [record.application_number, record.sponsor_name]));
}
