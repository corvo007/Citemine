import { z } from "zod";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { databaseJson, recordFromSections, pageOffset, searchCursor } from "./DatabaseShared";
import { isJsonObject, renderJson, sectionsByKey } from "@/Lib/Evidence/DatabaseRecordText";
const BASE = "https://reactome.org/ContentService/data/";
const CONTEXT =
  "Reactome curated pathway knowledge. Inspect species, inferred status and literature references; pathway membership is not a causal or treatment-effect estimate.";
const pathwaySchema = z.object({
  stId: z.string(),
  displayName: z.string(),
  stIdVersion: z.string().optional(),
  speciesName: z.string().optional(),
});
export async function searchReactome(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  if (!/^[A-Z0-9]{6,10}$/u.test(p.query))
    throw new BadRequestError(
      "Reactome discovery uses a UniProt accession, e.g. Q01650. Resolve the gene with UniProt first.",
    );
  const sourceUrl = BASE + "mapping/UniProt/" + p.query + "/pathways";
  const rows = z.array(pathwaySchema).parse(await databaseJson(sourceUrl, signal)),
    offset = pageOffset(p);
  return {
    source: "reactome",
    query: p.query,
    sourceUrl,
    total: rows.length,
    items: rows.slice(offset, offset + p.pageSize).map((x) => ({
      id: x.stId,
      title: x.displayName,
      url: "https://reactome.org/content/detail/" + x.stId,
      description: x.speciesName,
    })),
    nextCursor: searchCursor(p, offset + p.pageSize < rows.length ? String(offset + p.pageSize) : null),
    coverage: CONTEXT + " Discovery maps the selected UniProt accession to pathways.",
  };
}
export async function readReactome(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  if (!/^R-[A-Z]{3}-\d+$/u.test(id)) throw new BadRequestError("Use a Reactome stable ID, e.g. R-HSA-352230.");
  const sourceUrl = BASE + "query/" + id,
    raw = await databaseJson(sourceUrl, signal),
    row = pathwaySchema.parse(raw);
  return recordFromSections(
    {
      source: "reactome",
      id: row.stId,
      title: row.displayName,
      url: "https://reactome.org/content/detail/" + row.stId,
      sourceUrl,
      version: row.stIdVersion ?? null,
      taxonId: null,
      coverage: CONTEXT,
    },
    raw,
    isJsonObject(raw)
      ? sectionsByKey(raw, { titles: REACTOME_TITLES, order: REACTOME_ORDER })
      : [{ id: "record", title: "Record", text: renderJson(raw) }],
    ["overview", "summation", "species", "goBiologicalProcess", "compartment"],
  );
}

const REACTOME_TITLES: Record<string, string> = {
  summation: "Summary",
  species: "Species",
  goBiologicalProcess: "GO biological process",
  compartment: "Compartments",
  hasEvent: "Events in this pathway",
  literatureReference: "Literature references",
  orthologousEvent: "Orthologous events in other species",
};
const REACTOME_ORDER = [
  "summation",
  "species",
  "goBiologicalProcess",
  "compartment",
  "hasEvent",
  "literatureReference",
];

/** Coverage and query inputs for the database guide. */
export const reactomeGuide =
  "reactome: curated biological pathways and participating events. Search by UniProt accession; omit taxonId and check species in returned records. Read stable pathway ID R-HSA-352230. Discovery is accession-to-pathway mapping, not arbitrary topic search; pathway membership alone does not establish intervention effects.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const reactomeExamples: readonly DatabaseExample[] = [{ query: "P43220", id: "R-HSA-381676" }];
