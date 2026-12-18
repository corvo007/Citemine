import { z } from "zod";
import { evidenceReadShape } from "./EvidenceRead";

export const databaseSourceSchema = z.enum([
  "jrct",
  "pmda",
  "uniprot",
  "hpa",
  "pubchem",
  "chembl",
  "reactome",
  "geo",
  "opentargets",
  "ctis",
  "euctr",
  "drugsfda",
  "ema",
  "eu_union",
]);
export type DatabaseSource = z.infer<typeof databaseSourceSchema>;
export const databaseResourceSchema = z.enum(["target", "molecule", "activity", "assay", "document", "disease"]);
export type DatabaseResource = z.infer<typeof databaseResourceSchema>;

export type DatabaseCategory = "clinical_regulatory" | "scientific";

/**
 * What one database is, as the rest of the system needs to know it. Its query guide, search, read
 * and record formatting live with its provider (src/Providers/Domain) and are registered in
 * ProviderRegistry; adding a database means one entry here and one there.
 */
export interface DatabaseSourceInfo {
  /** Reader-facing name for reference lists and evidence cards. */
  displayName: string;
  /** Domain rule layer this database activates when requested or frozen in DR. */
  category: DatabaseCategory;
  /** The source as users write it in a question; DR must then query it at least once. */
  mentionPattern: RegExp;
  /** Which of the shared optional search/read parameters this source accepts. */
  taxonId: boolean;
  resources: readonly DatabaseResource[];
  /** Records whose id starts with this prefix page their underlying evidence with dataCursor. */
  dataCursorIdPrefix: string | null;
}
/** A live sample a source ships for its smoke check: a search expected to return hits, and a record to read. */
export interface DatabaseExample {
  query: string;
  id: string;
  taxonId?: number;
  resource?: DatabaseResource;
}
const plain = { taxonId: false, resources: [], dataCursorIdPrefix: null } as const;
// Mention patterns: acronyms that are also common words or other abbreviations (HPA axis, GEO alone)
// require the full name or a database-specific context.
export const DATABASE_SOURCES: Record<DatabaseSource, DatabaseSourceInfo> = {
  jrct: {
    displayName: "Japan Registry of Clinical Trials (jRCT)",
    category: "clinical_regulatory",
    mentionPattern: /\bjRCT\b|Japan Registry of Clinical Trials/iu,
    ...plain,
  },
  pmda: {
    displayName: "Pharmaceuticals and Medical Devices Agency (PMDA)",
    category: "clinical_regulatory",
    mentionPattern: /\bPMDA\b|Pharmaceuticals and Medical Devices Agency/u,
    ...plain,
  },
  uniprot: {
    displayName: "UniProt",
    category: "scientific",
    mentionPattern: /\bUniProt(?:KB)?\b/iu,
    ...plain,
    taxonId: true,
  },
  hpa: {
    displayName: "Human Protein Atlas",
    category: "scientific",
    mentionPattern: /Human Protein Atlas|proteinatlas\.org/iu,
    ...plain,
  },
  pubchem: { displayName: "PubChem", category: "scientific", mentionPattern: /\bPubChem\b/iu, ...plain },
  chembl: {
    displayName: "ChEMBL",
    category: "scientific",
    mentionPattern: /\bChEMBL\b/iu,
    ...plain,
    taxonId: true,
    resources: ["target", "molecule", "activity", "assay", "document"],
  },
  reactome: { displayName: "Reactome", category: "scientific", mentionPattern: /\bReactome\b/iu, ...plain },
  geo: {
    displayName: "Gene Expression Omnibus (GEO)",
    category: "scientific",
    mentionPattern:
      /Gene Expression Omnibus|\bGEO\s*(?:database|datasets?|series|accessions?|数据库|数据集)|\bGSE\d{3,}\b/iu,
    ...plain,
    taxonId: true,
  },
  opentargets: {
    displayName: "Open Targets Platform",
    category: "scientific",
    mentionPattern: /\bOpen\s?Targets\b/iu,
    ...plain,
    resources: ["target", "disease"],
    dataCursorIdPrefix: "association:",
  },
  ctis: {
    displayName: "EU Clinical Trials Information System (CTIS)",
    category: "clinical_regulatory",
    mentionPattern: /\bCTIS\b|Clinical Trials Information System/u,
    ...plain,
  },
  euctr: {
    displayName: "EU Clinical Trials Register",
    category: "clinical_regulatory",
    mentionPattern: /\bEUCTR\b|EU Clinical Trials Register|clinicaltrialsregister\.eu|\bEudraCT\b/iu,
    ...plain,
  },
  drugsfda: {
    displayName: "Drugs@FDA",
    category: "clinical_regulatory",
    mentionPattern: /Drugs@FDA|Drugs at FDA/iu,
    ...plain,
  },
  ema: {
    displayName: "European Medicines Agency",
    category: "clinical_regulatory",
    mentionPattern: /\bEMA\b|European Medicines Agency|\bEPAR\b/u,
    ...plain,
  },
  eu_union: {
    displayName: "European Commission Union Register of medicinal products",
    category: "clinical_regulatory",
    mentionPattern: /Union Register|Community Register|欧盟上市(?:登记|注册)/iu,
    ...plain,
  },
};
export const databaseSearchSchema = z
  .object({
    source: databaseSourceSchema.describe(
      "One database per call. Choose it from the research question; use separate calls for complementary sources and synthesize their records. See the database guide for capabilities and suggested order.",
    ),
    query: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .describe(
        "Source-specific text, identifier or URL; see the database guide. Reactome requires a UniProt accession, ChEMBL activity a target CHEMBL ID, Open Targets disease an ENSG ID, and PMDA a drug/brand name (English Review Reports index) or official product landing URL.",
      ),
    resource: databaseResourceSchema
      .optional()
      .describe(
        "Only ChEMBL (target/molecule/activity/assay/document) and Open Targets (target/disease). Omit for other sources.",
      ),
    taxonId: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        "NCBI taxonomy ID; supported only by UniProt, ChEMBL and GEO. Confirm organism before combining records.",
      ),
    pageSize: z.number().int().min(1).max(50).default(10).describe("Results per page, 1–50 (default 10)"),
    cursor: z
      .string()
      .min(1)
      .max(5000)
      .optional()
      .describe("nextCursor from the previous page; keep query, source, resource, taxonId and pageSize unchanged"),
  })
  .strict();
export type DatabaseSearch = z.infer<typeof databaseSearchSchema>;
export const databaseReadSchema = z
  .object({
    source: databaseSourceSchema.describe("The source that returned the selected search hit."),
    id: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .describe(
        "Exact ID returned by that source. Preserve typed prefixes; do not reuse another database's ID without resolving the mapping.",
      ),
    dataCursor: z
      .string()
      .min(1)
      .max(5000)
      .optional()
      .describe(
        "Open Targets evidence page from nextDataCursor. Omit text cursor when advancing to another data page.",
      ),
    section: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe(
        "Omit for the core sections plus an index of every section (sources without core sections return all); all for every section; raw for the upstream response; index for section IDs and sizes; or an exact section ID from the index",
      ),
    ...evidenceReadShape,
  })
  .strict();
export type DatabaseRead = z.infer<typeof databaseReadSchema>;
export const databaseHitSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.url(),
  description: z.string().optional(),
  taxonId: z.number().int().nullable().optional(),
});
export const databasePageSchema = z.object({
  source: databaseSourceSchema,
  query: z.string(),
  sourceUrl: z.url(),
  items: z.array(databaseHitSchema),
  total: z.number().int().nonnegative().nullable(),
  nextCursor: z.string().nullable(),
  coverage: z.string(),
});
export type DatabasePage = z.infer<typeof databasePageSchema>;
export const databaseRecordSchema = z.object({
  source: databaseSourceSchema,
  id: z.string(),
  title: z.string(),
  url: z.url(),
  sourceUrl: z.url(),
  accessedAt: z.iso.datetime(),
  version: z.string().nullable(),
  taxonId: z.number().int().nullable(),
  coverage: z.string(),
  sections: z.array(z.object({ id: z.string(), title: z.string(), text: z.string() })).min(1),
  /** Section IDs the source reads by default. Absent on records frozen before 2026-11-23 and on sources without a formatter. */
  coreSections: z.array(z.string()).optional(),
  raw: z.json(),
  dataCursor: z.string().optional(),
  nextDataCursor: z.string().nullable().optional(),
});
export type DatabaseRecord = z.infer<typeof databaseRecordSchema>;
export const databaseEvidenceSchema = z.object({
  kind: z.literal("database_record"),
  canonicalId: z.string(),
  snapshot: databaseRecordSchema,
  accessDate: z.string(),
  url: z.url(),
});
export type DatabaseEvidence = z.infer<typeof databaseEvidenceSchema>;
export const databaseReferenceSchema = databaseEvidenceSchema.extend({ refNum: z.number().int().positive() });
export type DatabaseReference = z.infer<typeof databaseReferenceSchema>;
export const databaseHandoffSchema = z.object({
  kind: z.literal("database_record"),
  canonicalId: z.string(),
  source: databaseSourceSchema,
  id: z.string(),
  dataCursor: z.string().optional(),
  title: z.string(),
  coverage: z.string(),
});
export type DatabaseHandoff = z.infer<typeof databaseHandoffSchema>;
export const databaseCursorSchema = z.object({ queryHash: z.string(), token: z.string() });
