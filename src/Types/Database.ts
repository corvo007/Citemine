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
/** Reader-facing database names for reference lists and evidence cards. */
export const DATABASE_SOURCE_NAMES: Record<DatabaseSource, string> = {
  jrct: "Japan Registry of Clinical Trials (jRCT)",
  pmda: "Pharmaceuticals and Medical Devices Agency (PMDA)",
  uniprot: "UniProt",
  hpa: "Human Protein Atlas",
  pubchem: "PubChem",
  chembl: "ChEMBL",
  reactome: "Reactome",
  geo: "Gene Expression Omnibus (GEO)",
  opentargets: "Open Targets Platform",
  ctis: "EU Clinical Trials Information System (CTIS)",
  euctr: "EU Clinical Trials Register",
  drugsfda: "Drugs@FDA",
  ema: "European Medicines Agency",
  eu_union: "European Commission Union Register of medicinal products",
};
export const databaseResourceSchema = z.enum(["target", "molecule", "activity", "assay", "document", "disease"]);
export const databaseSearchSchema = z.object({
  source: databaseSourceSchema.describe(
    "One database per call. Choose it from the research question; use separate calls for complementary sources and synthesize their records. See the database guide for capabilities and suggested order.",
  ),
  query: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .describe(
      "Source-specific text, identifier or URL; see the database guide. Reactome requires a UniProt accession, ChEMBL activity a target CHEMBL ID, Open Targets disease an ENSG ID, and PMDA a product landing URL.",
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
});
export type DatabaseSearch = z.infer<typeof databaseSearchSchema>;
export const databaseReadSchema = z.object({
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
    .describe("Open Targets evidence page from nextDataCursor. Omit text cursor when advancing to another data page."),
  section: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe("all (default), raw, index (list section IDs), or an exact section ID from index"),
  ...evidenceReadShape,
});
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
