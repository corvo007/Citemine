/**
 * CiteMine MCP Server — atomic tools for AI agents.
 *
 * Launched via: citemine --mcp
 * Or configured in MCP client: { "command": "npx", "args": ["tsx", "src/MCP.ts"] }
 *
 * 18 tools + 3 prompts. All tools are synchronous (no polling).
 * MCP.ts is a pure adapter — zero business logic, all calls go through daemonFetch.
 */

import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ensureDaemon, daemonFetch, daemonListPapersPage, DaemonError } from "@/Lib/DaemonClient";
import { CITEMINE_VERSION } from "@/Lib/Version";
import type { PaperMetadata, RetrieveResult, CorpusOverview } from "@/Types/Library";
import { libraryNameSchema } from "@/Types/Library";

import { paperTypeSchema, sciQuartileSchema } from "@/Types/Query";
import { formatTrialList, formatTrialDetail } from "@/Providers/Domain/ClinicalTrialsFormat";
import { formatDrugLabelLookup, formatDrugSafety } from "@/Providers/Domain/OpenFdaFormat";
import { databaseSourceSchema, databaseSearchSchema, databaseReadSchema, databaseRecordSchema } from "@/Types/Database";
import { formatDatabaseRecord } from "@/Providers/Domain/DatabaseShared";
import { localDate } from "@/Lib/LocalDate";
import { splitContextPrefix } from "@/Lib/ContextPrefix";
import { TIER_LABELS } from "@/Services/Query/Evidence";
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

const server = new McpServer({
  name: "citemine",
  version: CITEMINE_VERSION,
});

// ── Error helper ───────────────────────────────────────────────

type McpResult = { content: [{ type: "text"; text: string }]; isError?: boolean };

function ok(text: string): McpResult {
  return { content: [{ type: "text" as const, text }] };
}

function fail(err: unknown): McpResult {
  if (err instanceof DaemonError) {
    let msg = err.body;
    try {
      msg = (JSON.parse(err.body) as { message?: string }).message ?? err.body;
    } catch {
      /* use raw body */
    }
    return { content: [{ type: "text" as const, text: `Error (${err.status}): ${msg}` }], isError: true };
  }
  return {
    content: [{ type: "text" as const, text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
    isError: true,
  };
}

// ── Discovery tools ────────────────────────────────────────────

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
  `Search ONE source per call: ${databaseSourceSchema.options.join(", ")}. Choose the source according to the user's question and evidence needed; the user need not specify it. For cross-database questions, consult database_guide, make separate calls to relevant sources, read selected records, then synthesize with source attribution. Resolve identifiers before dependent lookups; independent lookups may run in parallel. Use only sources relevant to the question. Returns discovery leads, total and nextCursor. Keep query, source, resource, taxonId and pageSize unchanged for continuation.`,
  databaseSearchSchema.shape,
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
  "Read a scientific database record using the same source and exact ID returned from search_database. Read records before citing or using their identifiers for cross-source lookups. Verify entity, organism and relevant experimental/regulatory context before combining evidence; preserve source attribution and disagreements. For large records, start with section=index to choose relevant sections. all/raw can span multiple text pages: pass returned nextCursor as cursor, keeping source/id/section unchanged, until the needed content is read. A single page is not the complete record; changed content rejects stale cursors.",
  databaseReadSchema.shape,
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

server.tool(
  "browser_download",
  "Save one article to a CiteMine library. First reuses existing indexed full text by DOI. Otherwise the paired, signed-in Edge/Chrome connector sends available article HTML for shared server-side extraction and body qualification before trying PDF/OCR. Both paths use the standard cleaning and indexing pipeline. Returns a job ID immediately; poll browser_download_status until finished. Login stays in the browser.",
  {
    articleUrl: z.string().url().describe("The article's landing page (publisher page or https://doi.org/… link)"),
    doi: z.string().optional().describe("The article's DOI, if known; existing indexed full text is looked up by it"),
    title: z.string().optional().describe("The article's title, if known"),
    libraryId: z.string().min(1).describe("The library the article goes to (see list_libraries)"),
  },
  async (request, extra) => {
    try {
      await ensureDaemon();
      return ok(
        JSON.stringify(await daemonFetch("/api/browser-connector/request", { body: request, signal: extra.signal })),
      );
    } catch (error) {
      return fail(error);
    }
  },
);
server.tool(
  "browser_download_status",
  "Read a browser library-import job, or connector connection status when jobId is omitted. done means saved or reused; acquisitionFormat identifies html or pdf for a new acquisition. downloadSkipped=true means existing indexed full text was reused without acquisition. abstract-only means no qualifying body text was indexed. Can cancel a pending job.",
  {
    jobId: z
      .string()
      .optional()
      .describe("Job ID from browser_download; omit to read the connector's connection status"),
    cancel: z.boolean().default(false).describe("true cancels the pending job given by jobId"),
  },
  async ({ jobId, cancel }, extra) => {
    try {
      await ensureDaemon();
      if (cancel && (jobId == null || jobId === "")) throw new Error("jobId is required to cancel");
      const path = jobId != null ? `/jobs/${encodeURIComponent(jobId)}${cancel ? "/cancel" : ""}` : "/status";
      return ok(
        JSON.stringify(
          await daemonFetch("/api/browser-connector" + path, { method: cancel ? "POST" : "GET", signal: extra.signal }),
        ),
      );
    } catch (error) {
      return fail(error);
    }
  },
);

server.tool(
  "search_online",
  "Search academic databases (PubMed, Semantic Scholar, CrossRef, OpenAlex). Returns candidate papers ranked by relevance + quality. Papers are NOT ingested — use ingest_papers to add selected ones to the library. Each call should target ONE search topic. Multiple queries should be reformulations of the SAME topic (synonyms, abbreviation expansions, translations) — NOT independent topics. For independent topics, make separate calls.",
  {
    queries: z
      .array(z.string())
      .min(1)
      .max(3)
      .describe(
        "Search queries for ONE topic — reformulations, synonyms, multilingual variants (max 3). For independent topics, make separate calls.",
      ),
    maxResults: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Max total results (default 15). Each result includes its full abstract; raise it for a broader sweep"),
    sources: z
      .array(
        z.enum([
          "semantic_scholar",
          "semantic_scholar_internal",
          "crossref",
          "openalex",
          "arxiv",
          "pubmed",
          "biorxiv",
          "core",
        ]),
      )
      .optional()
      .describe("Only search these databases (default: all enabled). E.g. ['arxiv', 'semantic_scholar']"),
    filters: z
      .object({
        minYear: z.number().optional().describe("Earliest publication year (e.g. 2020)"),
        maxYear: z.number().optional().describe("Latest publication year"),
        minCitationCount: z.number().optional().describe("Minimum citation count"),
        languages: z
          .array(z.string().min(2).max(2))
          .optional()
          .describe("ISO 639-1 language codes (e.g. 'en', 'zh', 'ja', 'ko', 'de', 'fr', 'es', 'pt', 'ru', 'it')"),
        excludeRetracted: z.boolean().optional().describe("Exclude retracted papers"),
        minSourceQuality: z.number().optional().describe("Min quality tier: 1=top, 2=high, 3=medium, 4=low"),
        minImpactFactor: z.number().optional().describe("Minimum journal Impact Factor"),
        maxSciQuartile: sciQuartileSchema.optional().describe("Max SCI quartile to include (e.g. 'Q2' includes Q1+Q2)"),
        excludeWarned: z.boolean().optional().describe("Exclude journals flagged by CAS warning list"),
        includePaperTypes: z.array(paperTypeSchema).optional().describe("Only include these paper types"),
        excludePaperTypes: z.array(paperTypeSchema).optional().describe("Exclude these paper types"),
      })
      .optional()
      .describe("Optional filters to narrow results"),
  },
  async ({ queries, maxResults, sources, filters }, extra) => {
    await ensureDaemon();
    try {
      const result = await daemonFetch<{ candidates: PaperEntry[]; diagnostics?: string[] }>(
        "/api/queries/search/online",
        {
          body: { queries, maxResults, sources, filters },
          signal: extra.signal,
        },
      );
      const diag =
        result.diagnostics != null && result.diagnostics.length > 0 ? `\n\nNote: ${result.diagnostics.join("; ")}` : "";
      if (result.candidates.length === 0) {
        const parts = ["No papers found."];
        parts.push(`Searched: ${queries.map((q) => `"${q}"`).join(", ")}`);
        if (sources != null && sources.length > 0) parts.push(`Sources: ${sources.join(", ")}`);
        if (filters != null) {
          const activeFilters = Object.entries(filters)
            .filter(([, v]) => v != null)
            .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
          if (activeFilters.length > 0) parts.push(`Filters: ${activeFilters.join(", ")}`);
        }
        if (diag.length > 0) parts.push(diag.trim());
        parts.push("Suggestions: try broader keywords, remove filters, or search different databases.");
        return ok(parts.join("\n"));
      }
      return ok(formatCandidates(result.candidates) + diag);
    } catch (err) {
      return fail(err);
    }
  },
);

server.tool(
  "get_references",
  "Get the reference list (backward) or citing papers (forward) of a known paper. The paper must have been ingested (exists in works table). Returns external paper metadata — use ingest_papers to add relevant ones to the library.",
  {
    paperId: z.string().min(1).describe("Paper ID (from search_library results or list_papers)"),
    direction: z
      .enum(["references", "citations"])
      .default("references")
      .describe("references = papers it cites; citations = papers that cite it"),
    limit: z.number().int().positive().max(100).default(20).describe("Max results"),
  },
  async ({ paperId, direction, limit }, extra) => {
    await ensureDaemon();
    try {
      const result = await daemonFetch<{ papers: PaperEntry[] }>(
        `/api/papers/${paperId}/references?direction=${direction}&limit=${limit}`,
        { signal: extra.signal },
      );
      if (result.papers.length === 0) return ok("No references/citations found for this paper.");
      return ok(formatRefList(result.papers, direction));
    } catch (err) {
      return fail(err);
    }
  },
);

server.tool(
  "find_similar",
  "Find semantically similar papers via Semantic Scholar recommendations. Returns paper metadata — use ingest_papers to add relevant ones.",
  {
    paperId: z.string().min(1).describe("Paper ID"),
    limit: z.number().int().positive().max(100).default(10).describe("Max results"),
  },
  async ({ paperId, limit }, extra) => {
    await ensureDaemon();
    try {
      const result = await daemonFetch<{ papers: PaperEntry[] }>(`/api/papers/${paperId}/similar?limit=${limit}`, {
        signal: extra.signal,
      });
      if (result.papers.length === 0) return ok("No similar papers found. Try get_references instead.");
      return ok(formatRefList(result.papers, "similar"));
    } catch (err) {
      return fail(err);
    }
  },
);

server.tool(
  "ingest_papers",
  "Download full text, OCR, chunk, and embed papers into the library. Papers already in the corpus are added to the library as they are, without downloading again. Pass candidateIds from search_online / get_references / find_similar results. Max 3 per call. Takes 10-60s per batch. If candidateIds are not found, search first.",
  {
    candidateIds: z
      .array(z.string())
      .min(1)
      .max(3)
      .describe("Candidate IDs from search_online / get_references / find_similar (e.g. 'cand-a1b2c3d4')"),
    libraryId: z
      .string()
      .min(1)
      .describe("The library the papers go to (see list_libraries; create_library for a new one)"),
  },
  async ({ candidateIds, libraryId }, extra) => {
    await ensureDaemon();
    try {
      const result = await daemonFetch<IngestResult>("/api/papers/ingest", {
        body: { candidateIds, libraryId },
        signal: extra.signal,
      });
      return ok(formatResolveAndIngestResult(result));
    } catch (err) {
      return fail(err);
    }
  },
);

// ── Retrieval tools ────────────────────────────────────────────

server.tool(
  "search_library",
  "Semantic search across every library (or one, with libraryId). Returns evidence passages ranked by relevance. Each result includes paperId (for get_paper_details, read_paper) and objectId (unique chunk identifier).",
  {
    query: z.string().min(1).describe("Search query"),
    paperIds: z
      .array(z.string())
      .optional()
      .describe("Restrict search to specific papers (paperIds from list_papers or search_library results)"),
    topK: z.number().int().positive().default(10).describe("Max results"),
    maxPerPaper: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("At most this many passages from any one paper (default: no limit); 1–2 spreads results across papers"),
    filters: z
      .object({
        minYear: z.number().optional().describe("Earliest publication year"),
        maxYear: z.number().optional().describe("Latest publication year"),
        minCitationCount: z.number().optional().describe("Minimum citation count"),
        languages: z
          .array(z.string().min(2).max(2))
          .optional()
          .describe("ISO 639-1 language codes (e.g. 'en', 'zh', 'ja', 'ko', 'de', 'fr', 'es', 'pt', 'ru', 'it')"),
        excludeRetracted: z.boolean().optional().describe("Exclude retracted papers"),
        minSourceQuality: z.number().optional().describe("Min quality tier: 1=top, 2=high, 3=medium, 4=low"),
        minImpactFactor: z.number().optional().describe("Minimum journal Impact Factor"),
        maxSciQuartile: sciQuartileSchema.optional().describe("Max SCI quartile (e.g. 'Q2' includes Q1+Q2)"),
        excludeWarned: z.boolean().optional().describe("Exclude journals flagged by CAS warning list"),
        includePaperTypes: z.array(paperTypeSchema).optional().describe("Only include these paper types"),
        excludePaperTypes: z.array(paperTypeSchema).optional().describe("Exclude these paper types"),
      })
      .optional()
      .describe("Optional filters to narrow results"),
    libraryId: z.string().optional().describe("Search only this library (default: every library)"),
  },
  async ({ query, paperIds, topK, maxPerPaper, filters, libraryId }, extra) => {
    await ensureDaemon();
    try {
      const result = await daemonFetch<{ results: RetrieveResult[] }>("/api/queries/search/library", {
        body: { query, paperIds, topK, maxPerPaper, filters, libraryId },
        signal: extra.signal,
      });
      if (result.results.length === 0) {
        const parts = ["No evidence found."];
        parts.push(`Query: "${query}"`);
        if (paperIds != null && paperIds.length > 0) parts.push(`Paper scope: ${paperIds.join(", ")}`);
        if (filters != null) {
          const activeFilters = Object.entries(filters)
            .filter(([, v]) => v != null)
            .map(([k, v]) => `${k}=${JSON.stringify(v)}`);
          if (activeFilters.length > 0) parts.push(`Filters: ${activeFilters.join(", ")}`);
        }
        parts.push("Suggestions: try different keywords, remove paperIds to search all papers, or remove filters.");
        return ok(parts.join("\n"));
      }
      return ok(formatEvidence(result.results));
    } catch (err) {
      return fail(err);
    }
  },
);

server.tool(
  "read_paper",
  "Read chunks from a paper by zero-based chunk index range. search_library results show 'chunk N' — use that N with startChunk/endChunk to read surrounding context. Pass the same libraryId used for search_library. The range is inclusive, with at most 5 chunks (endChunk - startChunk + 1 ≤ 5).",
  {
    paperId: z.string().min(1).describe("Paper ID"),
    startChunk: z.number().int().min(0).describe("Start chunk index"),
    endChunk: z.number().int().min(0).describe("Inclusive end chunk index (endChunk - startChunk + 1 ≤ 5)"),
    libraryId: z.string().optional().describe("Optional: read the paper only if it is in this library"),
  },
  async ({ paperId, startChunk, endChunk, libraryId }, extra) => {
    await ensureDaemon();
    try {
      const result = await daemonFetch<{ chunks: ChunkEntry[] }>("/api/papers/read", {
        body: { paperId, startChunk, endChunk, libraryId },
        signal: extra.signal,
      });
      if (result.chunks.length === 0) return ok("No chunks found for the given range.");
      return ok(formatChunks(result.chunks));
    } catch (err) {
      return fail(err);
    }
  },
);

server.tool(
  "get_paper_details",
  "Get complete metadata for a paper: title, authors, journal, IF, quartile, citation count, abstract. Zero cost (local DB query).",
  {
    paperId: z.string().min(1).describe("Paper ID (from search_library or list_papers)"),
    libraryId: z.string().optional().describe("Optional: find the paper only if it is in this library"),
  },
  async ({ paperId, libraryId }, extra) => {
    await ensureDaemon();
    try {
      const libParam = libraryId != null ? `?libraryId=${libraryId}` : "";
      const result = await daemonFetch<PaperMetadata>(`/api/papers/${paperId}${libParam}`, { signal: extra.signal });
      return ok(formatPaperDetails(result));
    } catch (err) {
      return fail(err);
    }
  },
);

// ── Perception tools ───────────────────────────────────────────

server.tool(
  "get_corpus_overview",
  "Get library statistics: total papers, full-text rate, year distribution, journal tier distribution, top journals.",
  {
    libraryId: z.string().optional().describe("Library ID (default: every library)"),
  },
  async ({ libraryId }, extra) => {
    await ensureDaemon();
    try {
      const libParam = libraryId != null ? `?libraryId=${libraryId}` : "";
      const result = await daemonFetch<{ overview: CorpusOverview }>(`/api/papers/stats${libParam}`, {
        signal: extra.signal,
      });
      return ok(formatCorpusOverview(result.overview));
    } catch (err) {
      return fail(err);
    }
  },
);

const LIST_PAPERS_PAGE_SIZE = 50;

server.tool(
  "list_papers",
  `List one library's papers with basic metadata (ID, title, year, journal, full-text status), ${LIST_PAPERS_PAGE_SIZE} per page, newest first. For the whole corpus use get_corpus_overview; to find papers on a topic use search_library.`,
  {
    libraryId: z.string().min(1).describe("Library ID (see list_libraries)"),
    offset: z.number().int().nonnegative().default(0).describe("Papers to skip, for the next page (default 0)"),
  },
  async ({ libraryId, offset }, extra) => {
    await ensureDaemon();
    try {
      const page = await daemonListPapersPage(libraryId, offset, LIST_PAPERS_PAGE_SIZE, extra.signal);
      if (page.total === 0)
        return ok(`Library ${libraryId} is empty. Use search_online + ingest_papers to add papers.`);
      if (page.papers.length === 0) return ok(`No papers at offset ${offset}: the library has ${page.total}.`);
      const lines = page.papers.map(
        (p) =>
          `${p.paperId} | ${p.title} | ${p.journal ?? "?"} | ${p.year ?? "?"} | ${p.fullTextAvailable ? "full-text" : "abstract-only"}`,
      );
      const end = offset + page.papers.length;
      const next = end < page.total ? ` Next page: offset=${end}.` : "";
      return ok(
        `${page.total} papers in library ${libraryId}, showing ${offset + 1}–${end}.${next}\n\n${lines.join("\n")}`,
      );
    } catch (err) {
      return fail(err);
    }
  },
);

// ── Library management ─────────────────────────────────────────

server.tool(
  "list_libraries",
  "List the user's libraries with paper counts (the paper sets Deep Research runs collect are not listed). Reads span every library unless they name one; writes (ingest, add, remove, browser_download) name their library.",
  {},
  async (_params, extra) => {
    await ensureDaemon();
    try {
      const result = await daemonFetch<{ libraries: LibEntry[] }>("/api/libraries", {
        body: { action: "list" },
        signal: extra.signal,
      });
      const own = result.libraries.filter((lib) => lib.origin !== "deep_research");
      const runs = result.libraries.length - own.length;
      const lines = own.map((lib) => `${lib.id} | ${lib.displayName} | ${lib.paperCount} papers`);
      const hidden = runs > 0 ? `\n\n${runs} Deep Research run collections are not listed.` : "";
      return ok(`${own.length} libraries:\n\n${lines.join("\n")}${hidden}`);
    } catch (err) {
      return fail(err);
    }
  },
);

server.tool(
  "create_library",
  "Create a new paper library and return its ID (a generated lib-… string, not derived from the name). Pass that ID as libraryId to ingest_papers, add_to_library and the other tools that write to a library.",
  {
    displayName: libraryNameSchema.describe("Display name"),
    description: z.string().optional().describe("Optional description"),
  },
  async ({ displayName, description }, extra) => {
    await ensureDaemon();
    try {
      const result = await daemonFetch<{ id: string }>("/api/libraries", {
        body: { action: "create", displayName, description },
        signal: extra.signal,
      });
      return ok(`Library "${displayName}" (${result.id}) created.`);
    } catch (err) {
      return fail(err);
    }
  },
);

server.tool(
  "add_to_library",
  "Tag an existing paper into a library. No data copy — papers are globally unique, libraries are tags.",
  {
    paperId: z.string().min(1).describe("Paper ID to add"),
    libraryId: z.string().min(1).describe("The library to tag the paper into"),
  },
  async ({ paperId, libraryId }, extra) => {
    await ensureDaemon();
    try {
      await daemonFetch("/api/papers/add-to-library", {
        body: { paperId, libraryId },
        signal: extra.signal,
      });
      return ok(`Paper ${paperId} tagged to library.`);
    } catch (err) {
      return fail(err);
    }
  },
);

server.tool(
  "remove_paper",
  "Remove a paper from a library. The paper data is preserved globally — only the library tag is removed.",
  {
    paperId: z.string().min(1).describe("Paper ID to remove"),
    libraryId: z.string().min(1).describe("The library to remove the paper from"),
  },
  async ({ paperId, libraryId }, extra) => {
    await ensureDaemon();
    try {
      await daemonFetch("/api/papers/remove", {
        body: { paperId, libraryId },
        signal: extra.signal,
      });
      return ok(`Paper ${paperId} removed from library.`);
    } catch (err) {
      return fail(err);
    }
  },
);

// ── Domain database tools (live query — not persisted, cite by canonical id + access date) ──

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
  "Resolve an ingredient/brand/product name to current FDA Structured Product Label (SPL) candidates, or fetch one exact SPL set by setId. Multiple label sets are never selected silently: choose the candidate whose brand/application/product type/route matches the claim, then call again with setId. The selected SPL supports current labeled uses, dosage, contraindications, warnings, and regulatory wording. Say individually FDA-approved only when its application context supports that wording; OTC monograph/unclassified SPL records are not product-specific approval evidence. A label is not an independent replication of the trials summarized in it.",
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

// ── MCP Prompts ────────────────────────────────────────────────

server.prompt(
  "literature_search",
  "Search academic databases for papers on a topic, acquire full text, and retrieve evidence.",
  async () => ({
    messages: [
      {
        role: "user" as const,
        content: {
          type: "text" as const,
          text: [
            "Search academic databases for papers on a topic, acquire full text, and retrieve evidence.",
            "",
            "Workflow:",
            "1. search_online — discover relevant papers (use multiple query variants: English + Chinese, synonyms, MeSH terms)",
            "2. Review candidates — decide which to ingest based on relevance, journal quality, and citation count",
            "3. ingest_papers — acquire full text for selected papers (max 3 per call)",
            "4. search_library — retrieve specific evidence passages from ingested papers",
            "5. read_paper — read surrounding context for key evidence chunks",
            "",
            "Tips:",
            "- Use get_corpus_overview first to see what's already in the library",
            "- Ingest high-quality papers first (Q1/Q2 journals, high citations)",
            "- search_library returns ranked evidence — start from the top",
            "- Use get_paper_details to verify source quality before citing",
          ].join("\n"),
        },
      },
    ],
  }),
);

server.prompt("evidence_check", "Verify a specific claim against the paper library.", async () => ({
  messages: [
    {
      role: "user" as const,
      content: {
        type: "text" as const,
        text: [
          "Verify a specific claim against the paper library.",
          "",
          "Workflow:",
          "1. search_library — search for evidence related to the claim",
          "2. read_paper — read the full context around matching evidence",
          "3. get_paper_details — verify source metadata (journal quality, year, citations)",
          "",
          "Tips:",
          "- Use precise, specific queries — not broad topic searches",
          "- Check multiple evidence passages — a single match may be out of context",
          "- Verify the source: high IF journal + recent year + many citations = stronger evidence",
        ].join("\n"),
      },
    },
  ],
}));

server.prompt(
  "citation_exploration",
  "Explore the citation network around a known paper to discover related work.",
  async () => ({
    messages: [
      {
        role: "user" as const,
        content: {
          type: "text" as const,
          text: [
            "Explore the citation network around a known paper to discover related work.",
            "",
            "Workflow:",
            "1. get_paper_details — confirm the seed paper is in the library",
            "2. get_references — find papers this paper cites (backward)",
            "3. find_similar — find semantically similar papers (lateral)",
            "4. Review candidates — identify the most relevant discoveries",
            "5. ingest_papers — acquire full text for selected papers",
            "6. search_library — retrieve specific evidence from newly ingested papers",
            "",
            "Tips:",
            "- Backward references reveal foundational work",
            "- Forward citations (direction: 'citations') reveal follow-up work",
            "- find_similar captures papers that cite different sources but study the same topic",
          ].join("\n"),
        },
      },
    ],
  }),
);

// ── Response formatting ────────────────────────────────────────

interface PaperEntry {
  candidateId?: string;
  inCorpus?: { paperId: string; fullText: boolean } | null;
  doi?: string | null;
  s2Id?: string | null;
  title: string;
  authors: string[];
  journal?: string | null;
  year?: number | null;
  citationCount?: number | null;
  impactFactor?: number | null;
  quartile?: string | null;
  isOpenAccess?: boolean;
  isRetracted?: boolean;
  abstract?: string | null;
}

interface ChunkEntry {
  objectId: string;
  paperId: string;
  chunkIndex: number;
  section: string | null;
  content: string;
  objectType?: string | null;
  paperTitle: string;
  authors: string[];
  journal: string;
  year: number;
  doi?: string | null;
}

interface LibEntry {
  id: string;
  displayName: string;
  origin: "user" | "deep_research";
  paperCount: number;
}

function formatCandidates(candidates: PaperEntry[]): string {
  const lines = candidates.map((c, i) => {
    const flags: string[] = [];
    if (c.isRetracted === true) flags.push("RETRACTED");
    if (c.isOpenAccess === true) flags.push("OA");
    const flagStr = flags.length > 0 ? ` [${flags.join(", ")}]` : "";
    const ids = [c.doi != null ? `DOI:${c.doi}` : null, c.s2Id != null ? `S2:${c.s2Id}` : null]
      .filter(Boolean)
      .join(" ");
    const line = `[${c.candidateId ?? i + 1}] ${c.title} | ${c.journal ?? "?"} ${c.quartile ?? ""} | ${c.year ?? "?"} | ${c.citationCount ?? 0} cit | ${ids}${flagStr}${corpusNote(c)}`;
    if (c.abstract != null && c.abstract.length > 0) return `${line}\n  ${c.abstract}`;
    return line;
  });
  return `${candidates.length} candidates found. Use ingest_papers with candidateIds to add papers to library.${corpusLegend(candidates)}\n\n${lines.join("\n\n")}`;
}

/** Marks a candidate already in CiteMine with the paperId that read_paper, add_to_library and the rest take. */
function corpusNote(p: PaperEntry): string {
  if (p.inCorpus == null) return "";
  return ` | in CiteMine: ${p.inCorpus.paperId} (${p.inCorpus.fullText ? "full text" : "abstract only"})`;
}

function corpusLegend(papers: PaperEntry[]): string {
  return papers.some((p) => p.inCorpus != null)
    ? ' Candidates marked "in CiteMine" are already in the corpus: ingest_papers adds them to a library without downloading again (abstract-only ones get another full-text attempt).'
    : "";
}

function formatRefList(papers: PaperEntry[], direction: string): string {
  const label = direction === "citations" ? "Citing papers" : direction === "similar" ? "Similar papers" : "References";
  const lines = papers.map((p, i) => {
    const ids = [p.doi != null ? `DOI:${p.doi}` : null, p.s2Id != null ? `S2:${p.s2Id}` : null]
      .filter(Boolean)
      .join(" ");
    return `[${p.candidateId ?? i + 1}] ${p.title} | ${p.journal ?? "?"} | ${p.year ?? "?"} | ${p.citationCount ?? 0} cit | ${ids}${corpusNote(p)}`;
  });
  return `${label} (${papers.length}):${corpusLegend(papers)}\n\n${lines.join("\n")}`;
}

function formatEvidence(results: RetrieveResult[]): string {
  const lines = results.map((r, i) => {
    const authors = r.authors.slice(0, 3).join(", ");
    const typeTag = r.chunkType !== "text" ? ` [${r.chunkType}]` : "";
    const chunk = ` chunk ${r.chunkIndex}`;
    // The stored "Title > Section: " header repeats the title shown above; the section gets its own line.
    const { section, body } = splitContextPrefix(r.content, r.paperTitle);
    const sectionLine = section != null ? `section: ${section}\n` : "";
    return `[${i + 1}] ${r.paperTitle} — ${authors} (${r.year}), ${r.journal} DOI:${r.doi ?? "n/a"} [score: ${r.score.toFixed(3)}]${typeTag}${chunk}\npaperId: ${r.paperId} | objectId: ${r.objectId}\n${sectionLine}${body}`;
  });
  return `${results.length} evidence passages:\n\n${lines.join("\n\n")}`;
}

function formatChunks(chunks: ChunkEntry[]): string {
  if (chunks.length === 0) return "No chunks found.";
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- length checked above
  const first = chunks[0]!;
  const header = `Paper: ${first.paperTitle} (${first.year}) | ${first.journal} | DOI:${first.doi ?? "n/a"}`;
  const body = chunks
    .map((c) => {
      const typeTag = c.objectType != null && c.objectType !== "text" ? ` [${c.objectType}]` : "";
      return `[${c.objectId}] chunk ${c.chunkIndex}${typeTag}${c.section != null ? ` — section: ${c.section}` : ""}\n${c.content}`;
    })
    .join("\n\n");
  return `${header}\n---\n${body}`;
}

interface IngestedPaper {
  paperId: string;
  title: string;
  fullText: boolean;
}

interface IngestResult {
  ingested: IngestedPaper[];
  alreadyExisted: IngestedPaper[];
  abstractOnly: Array<{ paperId: string; title: string; doi: string | null; reason: string }>;
  notFound: string[];
  failed: string[];
  embedFailed?: string;
  message?: string;
}

function formatIngestedLines(papers: IngestedPaper[]): string {
  return papers.map((p) => `  ${p.paperId}: "${p.title}" [${p.fullText ? "full-text" : "abstract-only"}]`).join("\n");
}

function formatResolveAndIngestResult(result: IngestResult): string {
  const parts: string[] = [];
  if (result.ingested.length > 0) {
    parts.push(`Ingested ${result.ingested.length} paper(s):\n${formatIngestedLines(result.ingested)}`);
  }
  if (result.alreadyExisted.length > 0) {
    parts.push(
      `Already in the corpus, added to this library without downloading again — ${result.alreadyExisted.length} paper(s):\n${formatIngestedLines(result.alreadyExisted)}`,
    );
  }
  if (result.abstractOnly.length > 0) {
    const lines = result.abstractOnly.map(
      (p) => `  ${p.paperId}: "${p.title}"${p.doi != null ? ` DOI:${p.doi}` : ""} — ${p.reason}`,
    );
    parts.push(
      `Added to this library without full text — ${result.abstractOnly.length} paper(s). Their metadata and abstract are kept, but no body is indexed, so search_library and read_paper do not return them; get_paper_details shows the abstract. If the browser connector is paired, browser_download can fetch the full text through the user's signed-in browser:\n${lines.join("\n")}`,
    );
  }
  if (result.notFound.length > 0) {
    parts.push(
      `Not found: ${result.notFound.join(", ")}. Use search_online, get_references, or find_similar first to get valid candidateIds.`,
    );
  }
  if (result.failed.length > 0) {
    parts.push(`Failed: ${result.failed.join(", ")}`);
  }
  if (result.embedFailed != null) {
    parts.push(`⚠ Embedding failed: ${result.embedFailed}. Ingested papers may not be searchable via search_library.`);
  }
  if (parts.length === 0) return "No papers processed.";
  const summary = parts.join("\n\n");
  return result.ingested.length > 0 || result.alreadyExisted.length > 0
    ? `${summary}\n\nUse search_library to find evidence within these papers.`
    : summary;
}

function formatPaperDetails(p: PaperMetadata): string {
  const authors = p.authors.join(", ");
  const lines = [
    `Title: ${p.title}`,
    `Authors: ${authors}`,
    `Journal: ${p.journal}${p.impactFactor != null ? ` (IF: ${p.impactFactor})` : ""}${p.quartile != null ? ` ${p.quartile}` : ""}`,
    `Year: ${p.year}`,
    p.doi != null ? `DOI: ${p.doi}` : null,
    p.citationCount != null
      ? `Citations: ${p.citationCount} (as recorded when the paper entered CiteMine, not refreshed; search_online shows each source's current count)`
      : null,
    `Full text: ${p.fullTextAvailable ? "yes" : "no"}${p.fulltextSource != null ? ` (${p.fulltextSource})` : ""}`,
    p.isRetracted ? "⚠ RETRACTED" : null,
    p.paperType != null ? `Type: ${p.paperType}` : null,
    p.abstract != null ? `\nAbstract: ${p.abstract}` : null,
  ];
  return `paperId: ${p.paperId}\n${lines.filter(Boolean).join("\n")}`;
}

function formatCorpusOverview(o: CorpusOverview): string {
  const lines = [
    `Total papers: ${o.totalPapers} (${o.fullText} full-text, ${o.abstractOnly} abstract-only)`,
    "",
    "Year distribution:",
    ...Object.entries(o.byYear)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 10)
      .map(([y, n]) => `  ${y}: ${n}`),
    "",
    `Journal tier distribution (${Object.entries(TIER_LABELS)
      .map(([tier, label]) => `tier${tier} = ${label}`)
      .join(", ")} journal quality):`,
    ...Object.entries(o.byJournalTier).map(([t, n]) => `  ${t}: ${n}`),
  ];
  if (o.topJournals.length > 0) {
    lines.push("", "Top journals:", ...o.topJournals.slice(0, 10).map((j) => `  ${j}`));
  }
  return lines.join("\n");
}

// ── Start server ───────────────────────────────────────────────

async function main(): Promise<void> {
  await ensureDaemon();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`MCP server error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
