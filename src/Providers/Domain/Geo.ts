import { z } from "zod";
import { BadRequestError, NotFoundError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { databaseFetch, databaseJson, recordFromSections, pageOffset, searchCursor } from "./DatabaseShared";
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
  return recordFromSections(
    { source: "geo", id, title, url, sourceUrl, version, taxonId: null, coverage: CONTEXT },
    { accession: id, softMetadata: text },
    softSections(text),
    ["overview", "summary", "design"],
  );
}

/** SOFT attribute names (after the `Series_` / `Sample_` … prefix) grouped into sections; the first group that claims a name wins. */
const SOFT_GROUPS: ReadonlyArray<{ id: string; title: string; claims: (name: string) => boolean }> = [
  { id: "summary", title: "Summary", claims: (name) => name === "summary" },
  { id: "design", title: "Overall design", claims: (name) => name === "overall_design" },
  { id: "samples", title: "Samples", claims: (name) => name === "sample_id" },
  { id: "people", title: "Contributors and contact", claims: (name) => /^(contributor|contact_)/u.test(name) },
  {
    id: "files_and_relations",
    title: "Supplementary files and relations",
    claims: (name) => /^(supplementary_file|relation)/u.test(name),
  },
  {
    id: "overview",
    title: "Title, accession, status, dates, type and organism",
    claims: (name) =>
      /^(title|geo_accession|status|submission_date|last_update_date|type|pubmed_id|platform_id|platform_organism|platform_taxid|sample_organism|sample_taxid|web_link|organism|taxid)/u.test(
        name,
      ),
  },
];
/** The SOFT text with every line kept as written, grouped by attribute; lines no group claims stay in "Other attributes". */
function softSections(text: string): DatabaseRecord["sections"] {
  const lines = text.split(/\r?\n/u).filter((line) => line.trim().length > 0);
  const owner = (line: string): string => {
    if (line.startsWith("^")) return "overview";
    const name = line.match(/^!\w+?_(\w[\w/]*) =/u)?.[1] ?? "";
    return SOFT_GROUPS.find((group) => group.claims(name))?.id ?? "other";
  };
  return [...SOFT_GROUPS, { id: "other", title: "Other attributes" }]
    .sort((a, b) => (a.id === "overview" ? -1 : b.id === "overview" ? 1 : 0))
    .map((group) => {
      const own = lines.filter((line) => owner(line) === group.id);
      // The index then shows how many samples there are without reading them.
      return {
        id: group.id,
        title: group.id === "samples" ? `Samples (${own.length})` : group.title,
        text: own.join("\n"),
      };
    })
    .filter((section) => section.text.length > 0);
}

/** Coverage and query inputs for the database guide. */
export const geoGuide =
  "geo: discover gene-expression/functional-genomics datasets and their study/sample metadata. Entrez GDS query, optional taxonId; read GEO accession for SOFT metadata. Useful for finding data matching an organism, tissue, condition or intervention. Does not download/analyze expression matrices or calculate differential expression.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const geoExamples: readonly DatabaseExample[] = [{ query: "SLC7A5 human", id: "GSE309482" }];
