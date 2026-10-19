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
import { searchJrct, readJrct } from "./Jrct";
import { searchUniprot, readUniprot, searchHpa, readHpa } from "./ProteinDatabases";
import { searchChembl, readChembl, searchPubchem, readPubchem } from "./ChemistryDatabases";
import { searchReactome, readReactome } from "./Reactome";
import { searchGeo, readGeo } from "./Geo";
import { searchOpenTargets, readOpenTargets } from "./OpenTargets";
import { searchPmda, readPmda } from "./Pmda";

export const DATABASE_GUIDE = [
  "Scientific database discovery → selected record → complete section/raw continuation. Search hits are discovery leads; cite records after reading them.",
  "jrct: free-text official Japanese registry search, then exact jRCT ID. Public HTML, all recruitment statuses.",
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
  let page: DatabasePage;
  switch (p.source) {
    case "jrct":
      page = await searchJrct(p, signal);
      break;
    case "pmda":
      page = await searchPmda(p, signal);
      break;
    case "uniprot":
      page = await searchUniprot(p, signal);
      break;
    case "hpa":
      page = await searchHpa(p, signal);
      break;
    case "pubchem":
      page = await searchPubchem(p, signal);
      break;
    case "chembl":
      page = await searchChembl(p, signal);
      break;
    case "reactome":
      page = await searchReactome(p, signal);
      break;
    case "geo":
      page = await searchGeo(p, signal);
      break;
    case "opentargets":
      page = await searchOpenTargets(p, signal);
      break;
  }
  return databasePageSchema.parse(page);
}
export async function readDatabase(input: DatabaseRead, signal?: AbortSignal): Promise<DatabaseRecord> {
  const p = databaseReadSchema.parse(input);
  if (p.dataCursor != null && (p.source !== "opentargets" || !p.id.startsWith("association:")))
    throw new BadRequestError("dataCursor is supported only for Open Targets association evidence pages.");
  switch (p.source) {
    case "jrct":
      return readJrct(p.id, signal);
    case "pmda":
      return readPmda(p.id, signal);
    case "uniprot":
      return readUniprot(p.id, signal);
    case "hpa":
      return readHpa(p.id, signal);
    case "pubchem":
      return readPubchem(p.id, signal);
    case "chembl":
      return readChembl(p.id, signal);
    case "reactome":
      return readReactome(p.id, signal);
    case "geo":
      return readGeo(p.id, signal);
    case "opentargets":
      return readOpenTargets(p.id, signal, p.dataCursor);
  }
}
