/**
 * CiteMine MCP Server — atomic tools for AI agents.
 *
 * Launched via: citemine --mcp
 * Or configured in MCP client: { "command": "npx", "args": ["tsx", "src/MCP.ts"] }
 *
 * 22 tools + 3 prompts. All tools are synchronous (no polling) except browser_download.
 * A pure adapter — zero business logic, all calls go through daemonFetch. The paper and library tools
 * are here; the database, trial and FDA tools in MCP/DomainTools, the prompts in MCP/Prompts, and the
 * text the paper tools return in MCP/Format.
 */

import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ensureDaemon, daemonFetch, daemonListPapersPage, setDaemonClientKind } from "@/Lib/Server/DaemonClient";
import { showTelemetryNoticeOnce } from "@/Lib/Server/TelemetryNotice";
import { flushMcpTelemetry, instrumentMcpTools } from "@/MCP/Telemetry";
import { CITEMINE_VERSION } from "@/Lib/Server/Version";
import type { PaperMetadata, RetrieveResult, CorpusOverview } from "@/Types/Library";
import { libraryNameSchema } from "@/Types/Library";
import type { LibraryListResponse, PaperReadResponse, RemovePaperResponse } from "@/Types/Api";
import { paperTypeSchema, sciQuartileSchema } from "@/Types/Query";
import { filterableDiscourseFunctionSchema } from "@/Types/Discourse";
import {
  SEARCH_ONLINE_DEFAULT_RESULTS,
  SEARCH_ONLINE_MAX_RESULTS,
  SEARCH_SOURCES_DESCRIPTION,
  searchSourceSchema,
} from "@/Types/MCP";
import { BoundedMap } from "@/Lib/Concurrency/BoundedMap";
import { ok, fail } from "@/MCP/Result";
import { registerDatabaseTools, registerTrialAndDrugTools } from "@/MCP/DomainTools";
import { registerPrompts } from "@/MCP/Prompts";
import {
  formatCandidates,
  formatCandidateDetails,
  formatRefList,
  formatEvidence,
  formatChunks,
  formatResolveAndIngestResult,
  formatPaperDetails,
  formatCorpusOverview,
  SEARCH_RESULT_BUDGET,
  type PaperEntry,
  type IngestResult,
} from "@/MCP/Format";

const server = new McpServer({
  name: "citemine",
  version: CITEMINE_VERSION,
});
// Before any tool is registered: each call is reported to the daemon's telemetry.
instrumentMcpTools(server);

/**
 * The candidates search_online, get_references and find_similar returned in this session, with their
 * abstracts, so get_paper_details can show one the result listed without it.
 */
const candidates = new BoundedMap<string, PaperEntry>(2000);

function rememberCandidates(papers: PaperEntry[]): void {
  for (const paper of papers) if (paper.candidateId != null) candidates.set(paper.candidateId, paper);
}

// ── Discovery tools ────────────────────────────────────────────

registerDatabaseTools(server);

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
  "Search the academic databases enabled in CiteMine's settings — of PubMed (through Europe PMC), Semantic Scholar (its API, or its website's search: semantic_scholar_internal), Crossref, OpenAlex, arXiv, bioRxiv and CORE. Returns candidate papers ranked by relevance + quality. Papers are NOT ingested — use ingest_papers to add selected ones to the library. Each call should target ONE search topic. Multiple queries should be reformulations of the SAME topic (synonyms, abbreviation expansions, translations) — NOT independent topics. For independent topics, make separate calls.",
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
      .max(SEARCH_ONLINE_MAX_RESULTS)
      .optional()
      .describe(
        `Candidates to return, best first (default ${SEARCH_ONLINE_DEFAULT_RESULTS}, at most ${SEARCH_ONLINE_MAX_RESULTS}). Each comes with its whole abstract, about 2,400 characters (most 1,500–3,000, a few up to 9,000). The result stays under ${SEARCH_RESULT_BUDGET.toLocaleString("en-US")} characters: candidates past that are listed without their abstracts, which get_paper_details shows by candidateId. ${SEARCH_ONLINE_DEFAULT_RESULTS} nearly always fit whole; raise it for a broader sweep`,
      ),
    sources: z.array(searchSourceSchema).optional().describe(SEARCH_SOURCES_DESCRIPTION),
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
    try {
      await ensureDaemon();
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
      rememberCandidates(result.candidates);
      return ok(formatCandidates(result.candidates, diag));
    } catch (err) {
      return fail(err);
    }
  },
);

server.tool(
  "get_references",
  "Get the reference list (backward) or citing papers (forward) of a known paper. The paper must be in CiteMine (a paperId from search_library, list_papers or ingest_papers). Returns external paper metadata — use ingest_papers to add relevant ones to the library.",
  {
    paperId: z.string().min(1).describe("Paper ID (from search_library results or list_papers)"),
    direction: z
      .enum(["references", "citations"])
      .default("references")
      .describe("references = papers it cites; citations = papers that cite it"),
    limit: z.number().int().positive().max(100).default(20).describe("Max results"),
  },
  async ({ paperId, direction, limit }, extra) => {
    try {
      await ensureDaemon();
      const result = await daemonFetch<{ papers: PaperEntry[] }>(
        `/api/papers/${paperId}/references?direction=${direction}&limit=${limit}`,
        { signal: extra.signal },
      );
      if (result.papers.length === 0) return ok("No references/citations found for this paper.");
      rememberCandidates(result.papers);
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
    try {
      await ensureDaemon();
      const result = await daemonFetch<{ papers: PaperEntry[] }>(`/api/papers/${paperId}/similar?limit=${limit}`, {
        signal: extra.signal,
      });
      if (result.papers.length === 0) return ok("No similar papers found. Try get_references instead.");
      rememberCandidates(result.papers);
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
    try {
      await ensureDaemon();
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
  "Semantic search across every library (or one, with libraryId). Returns evidence passages ranked by relevance. Each result includes paperId (for get_paper_details, read_paper) and objectId (unique chunk identifier). Ask one question per call: passages are ranked against the whole query, so a query joining independent questions (say, a mechanism and a reported value) ranks passages that answer only one part low. Put each part in its own call.",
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
      .default(2)
      .describe(
        "At most this many passages from any one paper (default 2, spreading results across papers); raise it to read one paper in depth",
      ),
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
    sentenceFunctions: z
      .array(filterableDiscourseFunctionSchema)
      .min(1)
      .optional()
      .describe(
        "Keep only passages in which a local sentence classifier labelled at least one sentence as LIMITATION (a weakness of the paper's own study), FUTURE (what the authors say should be done next) or GAP (what the field does not know or has not done). The query still ranks the passages. The labels are a classifier's, miss some sentences, and exist only for English full-text papers, so this narrows the search: leave it out to search everything. A statement of a gap or of future work dates from the paper's year; check whether later papers address it.",
      ),
  },
  async ({ query, paperIds, topK, maxPerPaper, filters, libraryId, sentenceFunctions }, extra) => {
    try {
      await ensureDaemon();
      const result = await daemonFetch<{ results: RetrieveResult[] }>("/api/queries/search/library", {
        body: { query, paperIds, topK, maxPerPaper, filters, libraryId, sentenceFunctions },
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
        if (sentenceFunctions != null) {
          parts.push(
            `Sentence functions: ${sentenceFunctions.join(", ")} (only passages the classifier labelled; papers it has not processed have none)`,
          );
        }
        parts.push(
          sentenceFunctions != null
            ? "Suggestions: search again without sentenceFunctions, try different keywords, or remove paperIds or filters."
            : "Suggestions: try different keywords, remove paperIds to search all papers, or remove filters.",
        );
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
    try {
      await ensureDaemon();
      const result = await daemonFetch<PaperReadResponse>("/api/papers/read", {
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
  "Get complete metadata for a paper: title, authors, journal, IF, quartile, citation count, abstract. Zero cost (local DB query). Also takes a candidateId from search_online, get_references or find_similar, to read that candidate's abstract before deciding to ingest it.",
  {
    paperId: z
      .string()
      .min(1)
      .describe("Paper ID (from search_library or list_papers), or a candidateId (cand-…) from a search result"),
    libraryId: z.string().optional().describe("Optional: find the paper only if it is in this library"),
  },
  async ({ paperId, libraryId }, extra) => {
    const candidate = candidates.get(paperId);
    if (candidate != null) return ok(formatCandidateDetails(candidate));
    if (paperId.startsWith("cand-")) {
      return fail(
        new Error(
          `${paperId} is not a candidate of this session's searches (candidate IDs last until the MCP server restarts). Search again for a current candidateId.`,
        ),
      );
    }
    try {
      await ensureDaemon();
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
    try {
      await ensureDaemon();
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
    try {
      await ensureDaemon();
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
    try {
      await ensureDaemon();
      const result = await daemonFetch<LibraryListResponse>("/api/libraries", {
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
    try {
      await ensureDaemon();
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
    try {
      await ensureDaemon();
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
  "Remove a paper from a library: that library's tag comes off the paper. A paper left in no library is deleted, with its PDF and indexed text, the next time CiteMine starts, so removing a paper from its last library is refused unless deleteIfLast is true — ask the user before passing it.",
  {
    paperId: z.string().min(1).describe("Paper ID to remove"),
    libraryId: z.string().min(1).describe("The library to remove the paper from"),
    deleteIfLast: z
      .boolean()
      .default(false)
      .describe(
        "true also removes the paper from its last library, which deletes it at CiteMine's next start (ask the user first)",
      ),
  },
  async ({ paperId, libraryId, deleteIfLast }, extra) => {
    try {
      await ensureDaemon();
      // The facts the papers page shows before it asks: which libraries the paper is in, by name.
      const paper = await daemonFetch<PaperMetadata>(`/api/papers/${encodeURIComponent(paperId)}`, {
        signal: extra.signal,
      });
      const { libraries } = await daemonFetch<LibraryListResponse>("/api/libraries", {
        body: { action: "list" },
        signal: extra.signal,
      });
      const label = (id: string) => {
        const lib = libraries.find((l) => l.id === id);
        if (lib == null) return id;
        return lib.origin === "deep_research" ? `a Deep Research run's papers (${id})` : `"${lib.displayName}" (${id})`;
      };
      const tags = paper.libraryIds ?? [];
      if (!tags.includes(libraryId)) {
        const where = tags.length > 0 ? tags.map(label).join(", ") : "no library";
        return fail(new Error(`Paper ${paperId} is not in library ${libraryId}; it is in ${where}.`));
      }
      if (tags.length === 1 && !deleteIfLast) {
        return fail(
          new Error(
            `Not removed: ${label(libraryId)} is the only library "${paper.title}" (${paperId}) is in. Without it the paper belongs to no library, and the next time CiteMine starts it is deleted together with its PDF and its indexed text; this cannot be undone. To keep the paper, add it to another library first (add_to_library). To delete it, ask the user, then call remove_paper again with deleteIfLast=true.`,
          ),
        );
      }
      const removed = await daemonFetch<RemovePaperResponse>("/api/papers/remove", {
        body: { paperId, libraryId },
        signal: extra.signal,
      });
      if (removed.libraryIds.length === 0) {
        return ok(
          `Removed ${paperId} from ${label(libraryId)}. It is now in no library: the next time CiteMine starts it is deleted together with its PDF and its indexed text, unless add_to_library puts it in a library before then.`,
        );
      }
      return ok(
        `Removed ${paperId} from ${label(libraryId)}. It stays in ${removed.libraryIds.map(label).join(", ")}, so nothing is deleted.`,
      );
    } catch (err) {
      return fail(err);
    }
  },
);

registerTrialAndDrugTools(server);

registerPrompts(server);

// ── Start server ───────────────────────────────────────────────

async function main(): Promise<void> {
  setDaemonClientKind("mcp");
  await ensureDaemon();
  await showTelemetryNoticeOnce();
  const transport = new StdioServerTransport();
  transport.onclose = flushMcpTelemetry;
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`MCP server error: ${fail(err).content[0].text}\n`);
  process.exit(1);
});
