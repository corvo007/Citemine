import { BadRequestError } from "@/Lib/Errors/ApiError";
import {
  databaseSearchSchema,
  databaseReadSchema,
  databasePageSchema,
  type DatabaseSearch,
  type DatabaseRead,
  type DatabasePage,
  type DatabaseRecord,
} from "@/Types/Database";
import { getDatabaseProvider } from "@/Lib/ProviderRouting/ProviderRegistry";

/** Selection and synthesis principles; agents that keep them in context read per-source details on demand. */
export const DATABASE_PRINCIPLES = [
  "CHOOSING SOURCES",
  "Choose databases yourself from the user's question, organism, jurisdiction and evidence needed; the user need not name a source. Each search_database call searches ONE source. For cross-database questions, call relevant sources separately, read selected records, and synthesize the findings. Use the smallest set that answers the question; suggested query orders are examples, not a requirement to query every database.",
  "Resolve ambiguous entities and source-specific identifiers before dependent queries. Independent queries may run in parallel. Use returned IDs/cross-references or verified name/structure matches; never invent an accession or assume IDs are interchangeable. Ask the user only when an unresolved ambiguity would materially change the answer.",
  "If a source is unavailable or empty, continue with relevant available sources and report the coverage gap. An empty search does not prove absence, and a source covering another jurisdiction or evidence type does not fill the same gap.",
  "Scientific database discovery → selected record → complete section/raw continuation. Search hits are discovery leads; cite records after reading them.",
  "SYNTHESIS AND PAGINATION",
  "Organize the answer around the research question. Attribute each claim to the record/source and access date; retain relevant species, tissue, compound form, assay, population, indication, jurisdiction and dates. Separate agreement, conflicting evidence and missing coverage. Shared underlying studies across databases are not independent replication; differing scopes or dates may explain discrepancies. Stop when the question has adequate support, and disclose unresolved gaps.",
  "Keep query, source, resource, taxonId and pageSize unchanged when using search nextCursor. Read cursor is separate and bound to content/version/section.",
  "One response is not necessarily the complete record: pass the returned nextCursor as cursor with source/id/section unchanged until the needed content is read. Database annotation, assay, expression, association and registry status support different claims.",
].join("\n");

/** Per-source coverage, query inputs, related tools and suggested query orders. */
export const DATABASE_SOURCE_GUIDE = [
  "SOURCE CAPABILITIES AND QUERY INPUTS",
  "jrct: Japanese clinical research registration, study design, interventions and recruitment status. Free-text official registry search, then exact jRCT ID. Public HTML, all recruitment statuses; registration alone does not establish efficacy.",
  "ClinicalTrials.gov (U.S. NLM, worldwide studies) uses search_clinical_trials/get_trial_details, or CLI domain trials/trial. For U.S. locations combine the term with AREA[LocationCountry]United States; country of recruitment is distinct from sponsor or regulator.",
  "ctis: EU/EEA CTIS public free-text search, then exact EU CT number. Full published JSON includes results/documents metadata and cross-registration IDs when available.",
  "euctr: legacy EU trial register free-text search, then returned trial/country ID or trial/results. Native pages contain up to 20 trials, so pageSize above 20 can return fewer items with nextCursor. Search both ctis and euctr; match cross-registration IDs before counting independent trials.",
  "drugsfda: U.S. approval/application records by drug, ingredient, sponsor or exact NDA/ANDA/BLA number; read returned application ID. Distinguish original approval, supplements and current product marketing status. FDA SPL and NDC listing alone do not establish approval.",
  "ema: EMA centralised-procedure human medicine metadata, name/substance/indication/EMA ID text search; read exact EMA product number. Status may be authorised, refused, withdrawn or pending; inspect dates and status.",
  "eu_union: European Commission human-product decisions by name/substance/indication/EU number; read returned h-number. Orphan designations are excluded. These EU sources do not cover every national authorisation. Official datasets are cached in memory for up to 10 minutes; cold reads may take about a minute.",
  "China: ChiCTR, the CDE drug-trial search and NMPA are not searchable here. ClinicalTrials.gov China records are a supplemental source, not a replacement for Chinese registries; report that coverage gap.",
  "uniprot: protein identity, gene names, organism, sequence and functional annotations. Use UniProt query syntax (e.g. gene:SLC7A5), optional taxonId; then read accession Q01650. Useful first for resolving protein identity and cross-references before pathway/activity queries.",
  "hpa: Human Protein Atlas tissue/cell expression and localization annotations; gene-symbol search (e.g. SLC7A5), then human ENSG ID. Human only. Distinguish RNA expression from protein evidence and inspect the measured tissue/cell context.",
  "pubchem: chemical identity, synonyms, structure and properties. Compound name lookup, then numeric CID. Useful first for resolving salts, stereochemistry and isotopes; chemical identity alone does not establish biological activity.",
  "chembl: bioactivity, tested targets, molecules, assays and source documents. resource target (default), molecule, activity, assay or document. Target search accepts UniProt accession or text. Activity query requires target CHEMBL ID. Read typed IDs (target:CHEMBL4459). Inspect assay type, target/organism, endpoint, units and relation before comparing potency.",
  "reactome: curated biological pathways and participating events. Search by UniProt accession; omit taxonId and check species in returned records. Read stable pathway ID R-HSA-352230. Discovery is accession-to-pathway mapping, not arbitrary topic search; pathway membership alone does not establish intervention effects.",
  "geo: discover gene-expression/functional-genomics datasets and their study/sample metadata. Entrez GDS query, optional taxonId; read GEO accession for SOFT metadata. Useful for finding data matching an organism, tissue, condition or intervention. Does not download/analyze expression matrices or calculate differential expression.",
  "opentargets: target annotations, target-disease associations and underlying evidence. Start with target text search; resource=disease with query=ENSG ID pages through that target's associated diseases, not disease-name search. Read returned target/association ID. Association records expose nextDataCursor for the next 50 underlying evidence rows; pass dataCursor and omit text cursor. Aggregate association score and evidence-row resourceScore are different quantities; association does not itself establish causality or drug efficacy.",
  "pmda: Japanese product review/approval documents. A targeted official product landing URL (https://www.pmda.go.jp/drugs/.../navi.html) discovers PDFs; read returned PDF URL or landing page. No general drug-name search. Obtain the official landing URL from an available web search/browser tool or a supplied source; do not fabricate it. Inspect indication, population, dates and document type.",
  "RELATED TOOLS",
  "ClinicalTrials.gov uses search_clinical_trials → get_trial_details for protocol, eligibility, endpoints and posted results/adverse events. It covers worldwide studies but is not a complete substitute for regional registries.",
  "openFDA uses get_drug_label for current SPL label candidates → read the selected setId, and get_drug_safety for FAERS spontaneous-report summaries. Match product, route and application context. FAERS counts have no exposure denominator and cannot establish incidence, causality or comparative safety. These are dedicated tools, not search_database source values.",
  "For research papers use search_online → ingest_papers → search_library/read_paper; check the existing library first when relevant. Database record reads provide structured evidence without requiring paper ingestion. Use papers for experimental methods/results and interpretation that database annotations do not supply.",
  "SUGGESTED QUERY ORDER — select only steps needed for the question; start directly at a later step when its identifiers/context are already verified",
  "Protein mechanism or target assessment: UniProt search/read to fix organism and accession → Reactome for pathways and ChEMBL target → activity → assay/document for measured activity. For human targets add HPA for expression and Open Targets target → associated diseases → underlying evidence. Use GEO for relevant datasets and papers for experimental validation. Resolve ENSG IDs through returned records; do not infer them from the UniProt accession.",
  "Compound activity: PubChem name → CID record to resolve chemical identity → ChEMBL molecule search/read using verified names or cross-references. For a specific target's activity, ChEMBL target search/read → resource=activity with that target CHEMBL ID → relevant assay/document records. Check that molecule identity, assay conditions and units match before combining values.",
  "Expression question: resolve gene/organism with UniProt (or an already verified ID) → HPA for human expression annotations → GEO for datasets matching tissue/condition and organism → papers for measured results. A GEO dataset hit alone cannot answer whether expression increased or decreased.",
  "Clinical development: query the registry matching the requested region first (Japan: jRCT; EU/EEA: CTIS plus legacy EU CTR; worldwide overview: ClinicalTrials.gov plus relevant regional registries) → read selected trial records/results → papers for published outcomes. Match cross-registration IDs, sponsor protocol IDs and study details before deduplicating; preserve uncertain matches.",
  "Approval and safety: start with the requested jurisdiction. U.S.: Drugs@FDA application/approval record → matched openFDA label → trials/papers for efficacy or event rates; add FAERS only for spontaneous-report signals. EU: EMA assessment/product record → EU Union decision for corresponding indication/date, or reverse the order for a decision-specific question. Japan: obtain official PMDA product landing URL → listed review PDFs. For cross-region questions query each relevant authority separately; trial registration is not approval.",
  "READING RECORDS",
  "For large records start with section=index to list exact section names and lengths, then read relevant section IDs. all (default) and raw can span multiple text pages; continue with nextCursor until the needed content is read. Text complete refers to the selected data page/section.",
].join("\n");

/** Complete guide for on-demand readers (MCP database_guide, CLI domain guide). */
export const DATABASE_GUIDE = `${DATABASE_PRINCIPLES}\n${DATABASE_SOURCE_GUIDE}`;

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
