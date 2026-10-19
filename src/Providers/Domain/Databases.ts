import { BadRequestError } from "@/Lib/ApiError";
import {
  databaseSearchSchema,
  databaseReadSchema,
  databasePageSchema,
  type DatabaseSearch,
  type DatabaseRead,
  type DatabasePage,
  type DatabaseRecord,
} from "@/Types/Database";
import { getDatabaseProvider } from "@/Lib/ProviderRegistry";

export const DATABASE_GUIDE = [
  "Scientific database discovery → selected record → complete section/raw continuation. Search hits are discovery leads; cite records after reading them.",
  "jrct: free-text official Japanese registry search, then exact jRCT ID. Public HTML, all recruitment statuses.",
  "ClinicalTrials.gov (U.S. NLM, worldwide studies) uses search_clinical_trials/get_trial_details, or CLI domain trials/trial. For U.S. locations combine the term with AREA[LocationCountry]United States; country of recruitment is distinct from sponsor or regulator.",
  "ctis: EU/EEA CTIS public free-text search, then exact EU CT number. Full published JSON includes results/documents metadata and cross-registration IDs when available.",
  "euctr: legacy EU trial register free-text search, then returned trial/country ID or trial/results. Native pages contain up to 20 trials, so pageSize above 20 can return fewer items with nextCursor. Search both ctis and euctr; match cross-registration IDs before counting independent trials.",
  "drugsfda: U.S. approval/application records by drug, ingredient, sponsor or exact NDA/ANDA/BLA number; read returned application ID. Distinguish original approval, supplements and current product marketing status. FDA SPL and NDC listing alone do not establish approval.",
  "ema: EMA centralised-procedure human medicine metadata, name/substance/indication/EMA ID text search; read exact EMA product number. Status may be authorised, refused, withdrawn or pending; inspect dates and status.",
  "eu_union: European Commission human-product decisions by name/substance/indication/EU number; read returned h-number. Orphan designations are excluded. These EU sources do not cover every national authorisation. Official datasets are cached in memory for up to 10 minutes; cold reads may take about a minute.",
  "China: ChiCTR (405 query page), CDE drug-trial public search (JavaScript security challenge), and NMPA (412 query page) are deferred as of 2026-10-20. They are not searchable sources here; CT.gov China records are a supplemental source, not a replacement for Chinese registries.",
  "uniprot: UniProt query (e.g. gene:SLC7A5), optional taxonId; then accession Q01650. Resolve organism before cross-source lookup.",
  "hpa: gene-symbol search (e.g. SLC7A5), then human ENSG ID. Human only.",
  "pubchem: compound name lookup, then numeric CID. Check stereochemistry/isotopes.",
  "chembl: resource target (default), molecule, activity, assay or document. Target search accepts UniProt accession or text. Activity query requires target CHEMBL ID. Read typed IDs (target:CHEMBL4459).",
  "reactome: search by UniProt accession; read stable pathway ID R-HSA-352230. Discovery is accession-to-pathway mapping.",
  "geo: Entrez GDS query, optional taxonId; read GEO accession for SOFT metadata. Does not download/analyze expression matrices.",
  "opentargets: target text search; resource=disease with query=ENSG ID pages through associated diseases. Read returned target/association ID. Association records expose nextDataCursor for the next 50 underlying evidence rows; pass dataCursor and omit text cursor. Aggregate association score and evidence-row resourceScore are different quantities.",
  "pmda: targeted official product landing URL (https://www.pmda.go.jp/drugs/.../navi.html) discovers PDFs; read returned PDF URL or landing page. No general drug-name search.",
  "Keep query, source, resource, taxonId and pageSize unchanged when using search nextCursor. Read cursor is separate and bound to content/version/section.",
  "Use section=index to list exact section names and lengths, all (default) for captured sections, or raw for captured payload. Text complete refers to the selected data page/section. Database annotation, assay, expression, association and registry status support different claims.",
].join("\n");

export async function searchDatabase(input: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const p = databaseSearchSchema.parse(input);
  if (p.resource != null && p.source !== "chembl" && p.source !== "opentargets")
    throw new BadRequestError("resource is supported only for ChEMBL/Open Targets.");
  if (p.source === "opentargets" && p.resource != null && !["target", "disease"].includes(p.resource))
    throw new BadRequestError("Open Targets supports target or disease discovery.");
  if (p.taxonId != null && !["uniprot", "chembl", "geo"].includes(p.source))
    throw new BadRequestError(
      "taxonId is supported only by UniProt, ChEMBL and GEO; other sources retain their native organism scope.",
    );
  return databasePageSchema.parse(await getDatabaseProvider(p.source).search(p, signal));
}
export async function readDatabase(input: DatabaseRead, signal?: AbortSignal): Promise<DatabaseRecord> {
  const p = databaseReadSchema.parse(input);
  if (p.dataCursor != null && (p.source !== "opentargets" || !p.id.startsWith("association:")))
    throw new BadRequestError("dataCursor is supported only for Open Targets association evidence pages.");
  return getDatabaseProvider(p.source).read(p, signal);
}
