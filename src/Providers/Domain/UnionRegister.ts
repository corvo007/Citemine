import { z } from "zod";
import { NotFoundError, ProviderError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { recordFromKeys } from "./DatabaseShared";
import { regulatoryData, regulatoryOffset, regulatoryCursor, matchesRegulatoryQuery } from "./RegulatoryData";

const URL = "https://ec.europa.eu/health/documents/community-register/ods/ods_products.json";
const CONTEXT =
  "European Commission Union Register: human medicinal-product decisions, including active, inactive and refused records. Inspect Type, Category, Status, AuthorisationDate and LastDecisionDate. Orphan designation is not marketing authorisation and is excluded here. Centralised decisions and the included nationally adopted decisions do not cover every national EU authorisation. Linked annex text is not included.";
const textSchema = z.object({ LanguageCode: z.string(), Text: z.string().nullable() }).catchall(z.json());
const productSchema = z
  .object({
    URI: z.url(),
    Type: z.string(),
    Category: z.string(),
    Name: z.array(textSchema),
    Status: z.string(),
    EUNumber: z.string().nullable(),
    ActiveSubstance: z.array(textSchema),
    AuthorisationDate: z.string().nullable(),
    LastDecisionDate: z.string().nullable(),
  })
  .catchall(z.json());
const datasetSchema = z.object({ data: z.array(productSchema) });
function identity(uri: string): string {
  const id = new globalThis.URL(uri).pathname.match(/\/html\/(ho?\d+)\.htm$/u)?.[1];
  if (id == null) throw new ProviderError("Unexpected Union Register human-product identity.", "eu_union", false);
  return id;
}
function name(values: z.infer<typeof textSchema>[]): string {
  return values.find((v) => v.LanguageCode === "EN")?.Text ?? values.map((v) => v.Text).join(" / ");
}
async function load(signal?: AbortSignal) {
  const snapshot = await regulatoryData(URL, signal);
  return { ...snapshot, rows: datasetSchema.parse(snapshot.raw).data.filter((r) => r.Type === "Human") };
}
export async function searchUnionRegister(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const snapshot = await load(signal),
    offset = regulatoryOffset(p, snapshot.version);
  const rows = snapshot.rows
    .filter((r) =>
      matchesRegulatoryQuery(
        p.query,
        [name(r.Name), name(r.ActiveSubstance), r.EUNumber, identity(r.URI), JSON.stringify(r["Indication"])].join(" "),
      ),
    )
    .sort((a, b) => a.URI.localeCompare(b.URI));
  return {
    source: "eu_union",
    query: p.query,
    sourceUrl: URL,
    total: rows.length,
    items: rows.slice(offset, offset + p.pageSize).map((r) => ({
      id: identity(r.URI),
      title: name(r.Name),
      url: r.URI.replace(/^http:/u, "https:"),
      description: `${r.EUNumber ?? "no EU number"}; ${r.Status}; authorised ${r.AuthorisationDate ?? "not supplied"}; last decision ${r.LastDecisionDate ?? "not supplied"}`,
    })),
    nextCursor: regulatoryCursor(p, snapshot.version, offset + p.pageSize, rows.length),
    coverage: CONTEXT + ` Dataset downloaded ${snapshot.fetchedAt}; content version ${snapshot.version}.`,
  };
}
export async function readUnionRegister(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  const snapshot = await load(signal),
    record = snapshot.rows.find((r) => identity(r.URI) === id);
  if (record == null)
    throw new NotFoundError(
      "Union Register human-product record not found; search EU authorisation numbers to resolve the exact h-number.",
    );
  return recordFromKeys(
    {
      source: "eu_union",
      id,
      title: name(record.Name),
      url: record.URI.replace(/^http:/u, "https:"),
      sourceUrl: URL,
      version: null,
      taxonId: 9606,
      coverage: CONTEXT + " Full published product row; dataset cache lifetime up to 10 minutes.",
    },
    record,
    { titles: UNION_TITLES, order: ["Name", "ActiveSubstance", "Indication", "MAH", "ATC"] },
    ["overview", "Name", "ActiveSubstance", "Indication", "MAH", "ATC"],
  );
}

/** Coverage and query inputs for the database guide. */
export const unionRegisterGuide =
  "eu_union: European Commission human-product decisions by name/substance/indication/EU number; read returned h-number. Orphan designations are excluded. These EU sources do not cover every national authorisation. Official datasets are cached in memory for up to 10 minutes; cold reads may take about a minute.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const unionRegisterExamples: readonly DatabaseExample[] = [{ query: "semaglutide", id: "h1251" }];

const UNION_TITLES: Record<string, string> = {
  Name: "Names",
  ActiveSubstance: "Active substances",
  Indication: "Indication",
  MAH: "Marketing authorisation holder",
  ATC: "ATC codes",
  CurrentAnnexLink: "Current annexes (product information documents)",
};
