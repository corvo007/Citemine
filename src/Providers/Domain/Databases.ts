import { BadRequestError } from "@/Lib/Errors/ApiError";
import {
  databaseSearchSchema,
  databaseReadSchema,
  databasePageSchema,
  databaseRecordSchema,
  getDatabaseSourceInfo,
  listDatabaseSourceInfos,
  type DatabaseSearch,
  type DatabaseRead,
  type DatabasePage,
  type DatabaseRecord,
  type DatabaseSource,
  type DatabaseSourceInfo,
} from "@/Types/Database";
import { getDatabaseProvider, listActiveDatabaseProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import { recordProviderAttempt } from "@/Lib/Telemetry/Telemetry";
import { isUpstreamParseError, wrapUpstreamParseError } from "./DatabaseShared";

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

/** Coverage gaps that no registered source fills. */
const COVERAGE_GAPS = [
  "China: ChiCTR, the CDE drug-trial search and NMPA are not searchable here. ClinicalTrials.gov China records are a supplemental source, not a replacement for Chinese registries; report that coverage gap.",
];
/** Cross-source guidance: dedicated tools, papers, which source first and how to combine them. */
const CROSS_SOURCE_GUIDE = [
  "RELATED TOOLS",
  "ClinicalTrials.gov (U.S. NLM, worldwide studies) uses search_clinical_trials/get_trial_details, or CLI domain trials/trial. For U.S. locations combine the term with AREA[LocationCountry]United States; country of recruitment is distinct from sponsor or regulator.",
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
  "A read without section returns the source's core sections and an index of every section with its size; read further sections by exact ID, all for every section, or raw for the upstream response. Any selection can span multiple text pages; continue with nextCursor until the needed content is read. Text complete refers to the selected data page/section.",
];

/** Per-source coverage and query inputs (each currently registered source's own paragraph), then cross-source guidance. */
export function getDatabaseSourceGuide(): string {
  return [
    "SOURCE CAPABILITIES AND QUERY INPUTS",
    ...listActiveDatabaseProviders().map((provider) => provider.guide),
    ...COVERAGE_GAPS,
    ...CROSS_SOURCE_GUIDE,
  ].join("\n");
}

/** Complete guide for on-demand readers (MCP database_guide, CLI domain guide). */
export function getDatabaseGuide(): string {
  return `${DATABASE_PRINCIPLES}\n${getDatabaseSourceGuide()}`;
}

/** Display names of the sources whose capability entry passes `accepts`, for a correcting error. */
function sourcesAccepting(accepts: (info: DatabaseSourceInfo) => boolean): string {
  return listDatabaseSourceInfos()
    .map((e) => e.info)
    .filter(accepts)
    .map((info) => info.displayName)
    .join(", ");
}

/** Shared optional parameters are checked against what the selected source declares it accepts. */
function checkSearchCapabilities(p: DatabaseSearch): void {
  const info = getDatabaseSourceInfo(p.source);
  if (info == null) throw new BadRequestError(`Unknown database source: ${p.source}`);
  if (p.resource != null && !info.resources.includes(p.resource))
    throw new BadRequestError(
      info.resources.length === 0
        ? `${info.displayName} takes no resource; omit it. resource is accepted by ${sourcesAccepting((s) => s.resources.length > 0)}.`
        : `${info.displayName} accepts resource ${info.resources.join(", ")}; got ${p.resource}.`,
    );
  if (p.taxonId != null && !info.taxonId)
    throw new BadRequestError(
      `${info.displayName} takes no taxonId and keeps its native organism scope; omit it and check species in the returned records. taxonId is accepted by ${sourcesAccepting((s) => s.taxonId)}.`,
    );
}

function checkReadCapabilities(p: DatabaseRead): void {
  const info = getDatabaseSourceInfo(p.source);
  if (info == null) throw new BadRequestError(`Unknown database source: ${p.source}`);
  const prefix = info.dataCursorIdPrefix;
  if (p.dataCursor != null && (prefix == null || !p.id.startsWith(prefix)))
    throw new BadRequestError(
      `dataCursor pages underlying evidence only for ${listDatabaseSourceInfos()
        .flatMap(({ info: s }) =>
          s.dataCursorIdPrefix == null ? [] : [`${s.displayName} records whose id starts with ${s.dataCursorIdPrefix}`],
        )
        .join(", ")}; omit it for this record.`,
    );
}

/** One call to a database, counted for telemetry; an abort is the caller's, not the database's. */
async function counted<T>(source: DatabaseSource, call: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    const result = await call();
    recordProviderAttempt("database", source, { ok: true, durationMs: Date.now() - started });
    return result;
  } catch (err) {
    const reported = isUpstreamParseError(err) ? wrapUpstreamParseError(source, `${source} database`, err) : err;
    if (!(reported instanceof Error && reported.name === "AbortError")) {
      recordProviderAttempt("database", source, { ok: false, durationMs: Date.now() - started, error: reported });
    }
    throw reported;
  }
}

export async function searchDatabase(input: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const p = databaseSearchSchema.parse(input);
  checkSearchCapabilities(p);
  return counted(p.source, async () => {
    const page = databasePageSchema.parse(await getDatabaseProvider(p.source).search(p, signal));
    if (page.source !== p.source) {
      throw new BadRequestError(`Database "${p.source}" returned mismatched page source "${page.source}"`);
    }
    return page;
  });
}

export async function readDatabase(input: DatabaseRead, signal?: AbortSignal): Promise<DatabaseRecord> {
  const p = databaseReadSchema.parse(input);
  checkReadCapabilities(p);
  return counted(p.source, async () => {
    const record = databaseRecordSchema.parse(await getDatabaseProvider(p.source).read(p, signal));
    if (record.source !== p.source) {
      throw new BadRequestError(`Database "${p.source}" returned mismatched record source "${record.source}"`);
    }
    return record;
  });
}
