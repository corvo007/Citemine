import { z } from "zod";
import { BadRequestError, ProviderError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord } from "@/Types/Database";
import { databaseFetch, databaseJson, recordFromJson, searchCursor, searchToken, pageOffset } from "./DatabaseShared";

const proteinSchema = z.object({
  primaryAccession: z.string(),
  organism: z.object({ taxonId: z.number() }).optional(),
  proteinDescription: z
    .object({ recommendedName: z.object({ fullName: z.object({ value: z.string() }) }).optional() })
    .optional(),
  entryAudit: z.object({ lastAnnotationUpdateDate: z.string(), entryVersion: z.number() }).optional(),
});
const UNIPROT = "https://rest.uniprot.org/uniprotkb/";
const PROTEIN_CONTEXT =
  "UniProt annotation with organism and evidence references; annotations are not new independent experiments.";
export async function searchUniprot(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const url = new URL(UNIPROT + "search");
  url.searchParams.set("query", p.taxonId == null ? p.query : "(" + p.query + ") AND organism_id:" + p.taxonId);
  url.searchParams.set("size", String(p.pageSize));
  url.searchParams.set("format", "json");
  const token = searchToken(p);
  if (token != null) url.searchParams.set("cursor", token);
  const response = await databaseFetch(url.href, signal);
  const data = z.object({ results: z.array(proteinSchema) }).parse(await response.json());
  const next = response.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/u)?.[1];
  const count = response.headers.get("x-total-results");
  return {
    source: "uniprot",
    query: p.query,
    sourceUrl: url.href,
    items: data.results.map((x) => ({
      id: x.primaryAccession,
      title: x.proteinDescription?.recommendedName?.fullName.value ?? x.primaryAccession,
      url: "https://www.uniprot.org/uniprotkb/" + x.primaryAccession,
      taxonId: x.organism?.taxonId ?? null,
    })),
    total: count == null ? null : Number(count),
    nextCursor: searchCursor(p, next == null ? null : new URL(next).searchParams.get("cursor")),
    coverage: PROTEIN_CONTEXT,
  };
}
export async function readUniprot(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  if (!/^[A-Z0-9]+(?:-\d+)?$/u.test(id)) throw new BadRequestError("Use a UniProt accession.");
  const sourceUrl = UNIPROT + id + ".json",
    raw = await databaseJson(sourceUrl, signal),
    p = proteinSchema.parse(raw);
  return recordFromJson(
    {
      source: "uniprot",
      id: p.primaryAccession,
      title: p.proteinDescription?.recommendedName?.fullName.value ?? id,
      url: "https://www.uniprot.org/uniprotkb/" + p.primaryAccession,
      sourceUrl,
      version: p.entryAudit == null ? null : p.entryAudit.entryVersion + " / " + p.entryAudit.lastAnnotationUpdateDate,
      taxonId: p.organism?.taxonId ?? null,
      coverage: PROTEIN_CONTEXT,
    },
    raw,
  );
}
const HPA_CONTEXT =
  "Human Protein Atlas gene-level annotation. RNA abundance, antibody staining and inferred localization are distinct evidence; inspect tissue, cell type and reliability.";
const hpaHitSchema = z.object({ Gene: z.string(), Ensembl: z.string(), "Gene description": z.string().optional() });
export async function searchHpa(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const url = new URL("https://www.proteinatlas.org/api/search_download.php");
  for (const [key, value] of Object.entries({ search: p.query, format: "json", columns: "g,gs,eg", compress: "no" }))
    url.searchParams.set(key, value);
  const raw = await databaseJson(url.href, signal);
  const hits = z.array(hpaHitSchema).parse(raw),
    offset = pageOffset(p);
  return {
    source: "hpa",
    query: p.query,
    sourceUrl: url.href,
    total: hits.length,
    items: hits.slice(offset, offset + p.pageSize).map((x) => ({
      id: x.Ensembl,
      title: x.Gene,
      description: x["Gene description"],
      url: "https://www.proteinatlas.org/" + x.Ensembl,
      taxonId: 9606,
    })),
    nextCursor: searchCursor(p, offset + p.pageSize < hits.length ? String(offset + p.pageSize) : null),
    coverage: HPA_CONTEXT + " Search-download endpoint returns a matched set; paging is local to that set.",
  };
}
export async function readHpa(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  if (!/^ENSG\d+$/u.test(id)) throw new BadRequestError("HPA requires a human Ensembl gene ID (ENSG...).");
  const sourceUrl = "https://www.proteinatlas.org/" + id + ".json",
    raw = await databaseJson(sourceUrl, signal);
  const p = hpaHitSchema.parse(raw);
  if (p.Ensembl !== id) throw new ProviderError("HPA identity mismatch.", "hpa", false);
  return recordFromJson(
    {
      source: "hpa",
      id,
      title: p.Gene,
      url: "https://www.proteinatlas.org/" + id,
      sourceUrl,
      version: null,
      taxonId: 9606,
      coverage: HPA_CONTEXT,
    },
    raw,
  );
}

/** Coverage and query inputs for the database guide. */
export const uniprotGuide =
  "uniprot: protein identity, gene names, organism, sequence and functional annotations. Use UniProt query syntax (e.g. gene:SLC7A5), optional taxonId; then read accession Q01650. Useful first for resolving protein identity and cross-references before pathway/activity queries.";

/** Coverage and query inputs for the database guide. */
export const hpaGuide =
  "hpa: Human Protein Atlas tissue/cell expression and localization annotations; gene-symbol search (e.g. SLC7A5), then human ENSG ID. Human only. Distinguish RNA expression from protein evidence and inspect the measured tissue/cell context.";
