/**
 * MCP tools over the scientific databases: the database guide, search and record reads, and the
 * ClinicalTrials.gov and openFDA tools (live queries — not persisted, cite by canonical id + access date).
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ensureDaemon, daemonFetch } from "@/Lib/Server/DaemonClient";
import { formatTrialList, formatTrialDetail } from "@/Providers/Domain/ClinicalTrialsFormat";
import { formatDrugLabelLookup, formatDrugSafety } from "@/Providers/Domain/OpenFdaFormat";
import {
  builtinDatabaseSourceSchema,
  mcpDatabaseSearchSchema,
  mcpDatabaseReadSchema,
  databaseRecordSchema,
} from "@/Types/Database";
import { formatDatabaseRecord } from "@/Providers/Domain/DatabaseShared";
import { localDate } from "@/Lib/LocalDate";
import {
  TRIAL_STATUSES,
  TRIAL_PHASES,
  fdaIsoDateSchema,
  getTrialBodySchema,
  getDrugLabelBodySchema,
  type TrialSearchPage,
  type ClinicalTrialDetail,
  type FdaAdverseEventSummary,
  type FdaDrugLabelLookup,
} from "@/Types/Domain";
import { ok, fail } from "@/MCP/Result";

/** database_guide, search_database and get_database_record. */
export function registerDatabaseTools(server: McpServer): void {
  server.tool(
    "database_guide",
    "Read the scientific database selection guide: what each source can answer, supported query syntax/IDs, regional coverage, and suggested cross-source workflows. Choose sources yourself from the user's research question; do not require the user to name databases. Consult this guide before using unfamiliar sources or planning a cross-database investigation.",
    {},
    async (_params, extra) => {
      try {
        await ensureDaemon();
        const result = await daemonFetch<{ guide: string }>("/api/domain/databases/guide", { signal: extra.signal });
        return ok(result.guide);
      } catch (error) {
        return fail(error);
      }
    },
  );
  server.tool(
    "search_database",
    `Search ONE source per call (built-in sources include ${builtinDatabaseSourceSchema.options.join(", ")}, plus any runtime database plugins; see database_guide for the live list). Choose the source according to the user's question and evidence needed; the user need not specify it. For cross-database questions, consult database_guide, make separate calls to relevant sources, read selected records, then synthesize with source attribution. Resolve identifiers before dependent lookups; independent lookups may run in parallel. Use only sources relevant to the question. Returns discovery leads, total and nextCursor. Keep query, source, resource, taxonId and pageSize unchanged for continuation.`,
    mcpDatabaseSearchSchema.shape,
    async (params, extra) => {
      try {
        await ensureDaemon();
        return ok(
          JSON.stringify(await daemonFetch("/api/domain/databases/search", { body: params, signal: extra.signal })),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );
  server.tool(
    "get_database_record",
    "Read a scientific database record using the same source and exact ID returned from search_database. Read records before citing or using their identifiers for cross-source lookups. Verify entity, organism and relevant experimental/regulatory context before combining evidence; preserve source attribution and disagreements. Without section it returns the core sections and an index of every section; read the further sections the question needs by ID (all = every section, raw = upstream response). Any selection can span multiple text pages: pass returned nextCursor as cursor, keeping source/id/section unchanged, until the needed content is read. A single page is not the complete record; changed content rejects stale cursors.",
    mcpDatabaseReadSchema.shape,
    async (params, extra) => {
      try {
        await ensureDaemon();
        const record = databaseRecordSchema.parse(
          await daemonFetch("/api/domain/databases/read", { body: params, signal: extra.signal }),
        );
        return ok(formatDatabaseRecord(record, params));
      } catch (error) {
        return fail(error);
      }
    },
  );
}

/** search_clinical_trials, get_trial_details, get_drug_label and get_drug_safety. */
export function registerTrialAndDrugTools(server: McpServer): void {
  server.tool(
    "search_clinical_trials",
    "Search ClinicalTrials.gov for trials by condition, intervention (drug), and/or free-text, with optional phase/status filters. Returns trial summaries (NCT id, phase, status, enrollment, primary outcome, whether results are posted). Live data — cite by NCT id + access date. Use get_trial_details for full protocol + posted results (per-arm outcomes + statistics + adverse events).",
    {
      condition: z.string().optional().describe("Condition/disease, e.g. 'type 2 diabetes'"),
      intervention: z.string().optional().describe("Intervention/drug, e.g. 'metformin'"),
      term: z.string().optional().describe("Free-text term across all fields"),
      status: z
        .array(z.enum(TRIAL_STATUSES))
        .optional()
        .describe("Filter by overall status, e.g. ['COMPLETED', 'RECRUITING']"),
      phase: z
        .enum(TRIAL_PHASES)
        .optional()
        .describe("Filter by phase — inclusive of combined phases (PHASE3 also matches Phase 2/3)"),
      pageSize: z.number().int().positive().max(50).optional().describe("Max results (default 20, max 50)"),
      cursor: z.string().optional().describe("nextCursor from the previous page; keep the same filters"),
    },
    async ({ condition, intervention, term, status, phase, pageSize, cursor }, extra) => {
      await ensureDaemon();
      try {
        const result = await daemonFetch<TrialSearchPage>("/api/domain/clinical-trials/search", {
          body: { condition, intervention, term, status, phase, pageSize, cursor },
          signal: extra.signal,
        });
        return ok(formatTrialList(result.trials, result));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.tool(
    "get_trial_details",
    "Fetch one clinical trial's full record from ClinicalTrials.gov by NCT id: protocol, eligibility, declared outcomes, and — when posted — outcome results (per-arm measured values + statistics) and serious adverse events. Live data — cite as the NCT id + access date.",
    getTrialBodySchema.shape,
    async (params, extra) => {
      const { nctId } = params;
      await ensureDaemon();
      try {
        const result = await daemonFetch<{ trial: ClinicalTrialDetail | null }>("/api/domain/clinical-trials/detail", {
          body: params,
          signal: extra.signal,
        });
        if (result.trial == null) return ok(`No trial found with id ${nctId}.`);
        return ok(formatTrialDetail(result.trial, undefined, params));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.tool(
    "get_drug_label",
    "Resolve an ingredient/brand/product name to current FDA Structured Product Label (SPL) candidates, or fetch one exact SPL set by setId (when setId is provided, it takes precedence and drugName is ignored). Multiple label sets are never selected silently: choose the candidate whose brand/application/product type/route matches the claim, then call again with setId. The selected SPL supports current labeled uses, dosage, contraindications, warnings, and regulatory wording. Say individually FDA-approved only when its application context supports that wording; OTC monograph/unclassified SPL records are not product-specific approval evidence. A label is not an independent replication of the trials summarized in it.",
    getDrugLabelBodySchema.shape,
    async (params, extra) => {
      await ensureDaemon();
      try {
        const response = await daemonFetch<{ result: FdaDrugLabelLookup }>("/api/domain/fda/drug-label", {
          body: params,
          signal: extra.signal,
        });
        return ok(formatDrugLabelLookup(response.result, params.sections, params));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.tool(
    "get_drug_safety",
    "Fetch a descriptive openFDA FAERS spontaneous-report signal summary for a drug: matching, serious, and death-outcome report-record counts plus top reported MedDRA reaction terms. These counts have no exposure denominator and cannot establish incidence, prevalence, causality, comparative safety, or absence of risk. No indication filter is exposed because openFDA cannot safely bind the indication and target drug to the same drug entry. Use trials for common treatment-emergent event rates, observational evidence for comparative/long-term risk, and FAERS only as a signal source.",
    {
      drugName: z.string().describe("Ingredient, brand, or product name, e.g. 'semaglutide' or 'Ozempic'"),
      startDate: fdaIsoDateSchema.optional().describe("Optional start date, YYYY-MM-DD"),
      endDate: fdaIsoDateSchema.optional().describe("Optional end date, YYYY-MM-DD"),
    },
    async ({ drugName, startDate, endDate }, extra) => {
      await ensureDaemon();
      try {
        const response = await daemonFetch<{ summary: FdaAdverseEventSummary | null }>("/api/domain/fda/drug-safety", {
          body: { drugName, startDate, endDate },
          signal: extra.signal,
        });
        if (response.summary == null) {
          return ok(
            `No matching FAERS report records were found for ${drugName}. Absence of reports is not evidence of absence of risk.`,
          );
        }
        return ok(formatDrugSafety(response.summary, localDate()));
      } catch (err) {
        return fail(err);
      }
    },
  );
}
