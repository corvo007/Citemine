import { z } from "zod";
import {
  clinicalTrialDetailSchema,
  drugIdentitySchema,
  fdaAdverseEventSummarySchema,
  fdaDrugLabelSchema,
} from "@/Types/Domain";
import { databaseReferenceSchema } from "@/Types/Database";

/**
 * Registry, regulator and database records as a Deep Research report or a follow-up cites them:
 * numbered `refNum`, with the complete typed snapshot frozen when the record was read, so a replay
 * or a later turn shows the same record without asking the live source again.
 */

export const clinicalTrialReferenceSchema = z.object({
  kind: z.literal("clinical_trial"),
  refNum: z.number().int().positive(),
  canonicalId: z.string(),
  nctId: z.string(),
  title: z.string(),
  phase: z.string().nullable(),
  status: z.string().nullable(),
  hasResults: z.boolean(),
  accessDate: z.string(),
  url: z.string(),
  /** Full typed response; formatter truncation never destroys source data. */
  snapshot: clinicalTrialDetailSchema,
});

export const fdaLabelReferenceSchema = z.object({
  kind: z.literal("fda_label"),
  refNum: z.number().int().positive(),
  canonicalId: z.string(),
  setId: z.string(),
  brandNames: z.array(z.string()),
  genericNames: z.array(z.string()),
  applicationNumbers: z.array(z.string()),
  productTypes: z.array(z.string()),
  effectiveTime: z.string().nullable(),
  version: z.string().nullable(),
  accessDate: z.string(),
  url: z.string(),
  sourceUrl: z.string(),
  identity: drugIdentitySchema.nullable(),
  snapshot: fdaDrugLabelSchema,
});

export const fdaSafetyReferenceSchema = z.object({
  kind: z.literal("fda_safety"),
  refNum: z.number().int().positive(),
  canonicalId: z.string(),
  drugName: z.string(),
  totalReportCount: z.number(),
  seriousReportCount: z.number(),
  deathReportCount: z.number(),
  datasetLastUpdated: z.string().nullable(),
  accessDate: z.string(),
  url: z.string(),
  snapshot: fdaAdverseEventSummarySchema,
});

export const domainReferenceSchema = z.discriminatedUnion("kind", [
  clinicalTrialReferenceSchema,
  fdaLabelReferenceSchema,
  fdaSafetyReferenceSchema,
  databaseReferenceSchema,
]);
export type DomainReference = z.infer<typeof domainReferenceSchema>;
