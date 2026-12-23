import { z } from "zod";
import { NotFoundError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { recordFromKeys } from "./DatabaseShared";
import { regulatoryData, regulatoryOffset, regulatoryCursor, matchesRegulatoryQuery } from "./RegulatoryData";

const URL = "https://www.ema.europa.eu/en/documents/report/medicines-output-medicines_json-report_en.json";
const CONTEXT =
  "EMA human medicine pages for the centralised procedure, including authorised, withdrawn/refused and other published application states. Inspect medicine_status and authorisation dates; an opinion or pending application is not a granted marketing authorisation. This source is not a census of all nationally authorised EU medicines.";
const medicineSchema = z
  .object({
    category: z.string(),
    name_of_medicine: z.string(),
    ema_product_number: z.string(),
    medicine_status: z.string(),
    active_substance: z.string(),
    medicine_url: z.url(),
    last_updated_date: z.string(),
  })
  .catchall(z.json());
const datasetSchema = z.object({
  meta: z.object({ total_records: z.number(), timestamp: z.string() }),
  data: z.array(medicineSchema),
});
async function load(signal?: AbortSignal) {
  const snapshot = await regulatoryData(URL, signal),
    data = datasetSchema.parse(snapshot.raw);
  return { ...snapshot, data };
}
export async function searchEmaMedicines(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const snapshot = await load(signal),
    offset = regulatoryOffset(p, snapshot.version);
  const rows = snapshot.data.data
    .filter((r) => r.category === "Human" && matchesRegulatoryQuery(p.query, JSON.stringify(r)))
    .sort((a, b) => a.ema_product_number.localeCompare(b.ema_product_number));
  return {
    source: "ema",
    query: p.query,
    sourceUrl: URL,
    total: rows.length,
    items: rows.slice(offset, offset + p.pageSize).map((r) => ({
      id: r.ema_product_number,
      title: r.name_of_medicine,
      url: r.medicine_url,
      description: `${r.active_substance}; ${r.medicine_status}; updated ${r.last_updated_date}`,
    })),
    nextCursor: regulatoryCursor(p, snapshot.version, offset + p.pageSize, rows.length),
    coverage: CONTEXT + ` Dataset timestamp: ${snapshot.data.meta.timestamp}; downloaded ${snapshot.fetchedAt}.`,
  };
}
export async function readEmaMedicines(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  const snapshot = await load(signal),
    record = snapshot.data.data.find((r) => r.ema_product_number === id && r.category === "Human");
  if (record == null)
    throw new NotFoundError("EMA human medicine record not found; use the exact EMA product number from search.");
  return recordFromKeys(
    {
      source: "ema",
      id,
      title: record.name_of_medicine,
      url: record.medicine_url,
      sourceUrl: URL,
      version: snapshot.data.meta.timestamp + "; " + record.last_updated_date,
      taxonId: 9606,
      coverage:
        CONTEXT +
        " Full published medicine metadata row; dataset cache lifetime up to 10 minutes. EPAR and product-information PDF contents are not included.",
    },
    record,
    {},
    ["overview"],
  );
}

/** Coverage and query inputs for the database guide. */
export const emaGuide =
  "ema: EMA centralised-procedure human medicine metadata, name/substance/indication/EMA ID text search; read exact EMA product number. Status may be authorised, refused, withdrawn or pending; inspect dates and status.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const emaExamples: readonly DatabaseExample[] = [{ query: "semaglutide", id: "EMEA/H/C/004174" }];
