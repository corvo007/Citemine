import { z } from "zod";
import { BadRequestError, NotFoundError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { databaseFetch, databaseJson, recordFromJson, pageOffset, searchCursor } from "./DatabaseShared";
const BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
const CONTEXT =
  "GEO public study metadata and deposited series description. Study/subseries/sample records can overlap; metadata retrieval does not analyze raw expression data.";
const summarySchema = z.object({
  accession: z.string(),
  title: z.string(),
  summary: z.string().optional(),
  taxon: z.string().optional(),
});
async function summaries(ids: string[], signal?: AbortSignal) {
  if (ids.length === 0) return [];
  const raw = await databaseJson(BASE + "esummary.fcgi?db=gds&retmode=json&id=" + ids.join(","), signal);
  const data = z.object({ result: z.record(z.string(), z.json()) }).parse(raw);
  return ids.map((id) => summarySchema.parse(data.result[id]));
}
export async function searchGeo(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const offset = pageOffset(p),
    url = new URL(BASE + "esearch.fcgi");
  const term = p.taxonId == null ? p.query : "(" + p.query + ") AND txid" + p.taxonId + "[Organism:exp]";
  for (const [k, v] of Object.entries({
    db: "gds",
    term,
    retmode: "json",
    retmax: String(p.pageSize),
    retstart: String(offset),
  }))
    url.searchParams.set(k, v);
  const data = z
    .object({ esearchresult: z.object({ count: z.string().regex(/^\d+$/u), idlist: z.array(z.string()) }) })
    .parse(await databaseJson(url.href, signal)).esearchresult;
  const rows = await summaries(data.idlist, signal),
    total = Number(data.count);
  return {
    source: "geo",
    query: p.query,
    sourceUrl: url.href,
    total,
    items: rows.map((x) => ({
      id: x.accession,
      title: x.title,
      description: x.taxon,
      url: "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=" + x.accession,
    })),
    nextCursor: searchCursor(p, offset + rows.length < total ? String(offset + rows.length) : null),
    coverage: CONTEXT,
  };
}
export async function readGeo(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  if (!/^G(?:SE|DS|SM|PL)\d+$/u.test(id)) throw new BadRequestError("Use a GEO accession, e.g. GSE279293.");
  const url = "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=" + id;
  const sourceUrl = url + "&targ=self&form=text&view=full";
  const response = await databaseFetch(sourceUrl, signal, { html: true }),
    text = await response.text();
  if (!text.includes("= " + id) || !text.includes("!"))
    throw new NotFoundError("GEO did not return a SOFT metadata record for " + id);
  const title = text.match(/^!(?:Series|Dataset|Sample|Platform)_title = (.+)$/mu)?.[1] ?? id;
  const version = text.match(/^!(?:Series|Dataset|Sample|Platform)_last_update_date = (.+)$/mu)?.[1] ?? null;
  return recordFromJson(
    { source: "geo", id, title, url, sourceUrl, version, taxonId: null, coverage: CONTEXT },
    { accession: id, softMetadata: text },
  );
}

/** Coverage and query inputs for the database guide. */
export const geoGuide =
  "geo: discover gene-expression/functional-genomics datasets and their study/sample metadata. Entrez GDS query, optional taxonId; read GEO accession for SOFT metadata. Useful for finding data matching an organism, tissue, condition or intervention. Does not download/analyze expression matrices or calculate differential expression.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const geoExamples: readonly DatabaseExample[] = [{ query: "SLC7A5 human", id: "GSE309482" }];
