import { Hono } from "hono";
import { splitContextPrefix } from "@/Lib/Evidence/ContextPrefix";
import { isLocalPdfLocation, isPdfFileName } from "@/Lib/Acquisition/StoredPdfUrl";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import { zValidator } from "@/Lib/Server/Validator";
import {
  listLibraryPapersPage,
  getPaperMetadata,
  getPaperFileResource,
  removePaperFromLibrary,
  getPaperLibraryIds,
  readPaperChunks,
  batchGetPaperSummaries,
  getWorkS2Id,
} from "@/Services/Library/PaperRepository";
import { getCorpusOverview, getPaperSourceBreakdown } from "@/Services/Library/CorpusStats";
import { cacheCandidates, getCachedCandidate } from "@/Services/Online/CandidateStore";
import { addPaperToLibrary } from "@/Services/Library/Libraries";
import { ingestPapers } from "@/Services/Ingestion/IngestPapers";
import { findCorpusMatches } from "@/Services/Library/CorpusMatches";
import { getPaperReferences, getPaperCitations, noLookupIdentifier } from "@/Services/Library/References";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";
import { libraryTargetSchema, removePaperBodySchema, PAPER_LIST_MAX_LIMIT } from "@/Types/Library";
import { getLibrary } from "@/Services/Library/Libraries";
import { mcpIngestPapersSchema, mcpReadPaperSchema } from "@/Types/MCP";
import { runIngestionPipeline } from "@/Services/Ingestion/IngestionPipeline";
import { fromStoredLocation, STAGING_DIRS } from "@/Services/Ingestion/ContentStore";
import { BadRequestError, NotFoundError } from "@/Lib/Errors/ApiError";
import { logOperation } from "@/Lib/Server/RequestLogger";
import { initRunMetrics, recordRunPath } from "@/Lib/Telemetry/RunAccumulator";
import { ingestSettled, type IngestCounts } from "@/Services/Telemetry/Runs";
import { fileResponse } from "@/Lib/Server/FileResponse";
import { randomUUID } from "node:crypto";
import { mkdirSync, existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename, join, resolve, relative } from "node:path";
import { type SseWriter, createObserverSseResponse } from "@/Lib/Pipeline/SSE";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { runWithLogContext } from "@/Lib/Logger";
import { DATA_DIR } from "@/DB/Client";
import {
  startBackgroundTask,
  attachObserver,
  detachObserver,
  cancelTask,
  isTaskKnown,
} from "@/Lib/Pipeline/TaskRegistry";
import { searchProviderConfig } from "@/Services/Settings";
import { getS2Recommendations, normalizeS2Paper } from "@/Providers/Clients/SemanticScholar";
import { checkHealth } from "@/Lib/Errors/ServiceHealth";
import type {
  PaperListResponse,
  PaperMetadata,
  PaperReadResponse,
  PaperStatsResponse,
  RemovePaperResponse,
  UploadResultEvent,
} from "@/Types/Api";

const DATA_ROOT = resolve(DATA_DIR);

export const papersRoute = new Hono();

/** GET /api/papers — list all ingested papers */
papersRoute.get(
  "/",
  describeRoute({
    tags: ["Papers"],
    summary: "列出所有已入库论文",
    responses: { 200: { description: "works 表全量记录" } },
  }),
  (c) => {
    // No libraryId lists every library; an unknown one is an error, not an empty list.
    const libraryId = c.req.query("libraryId") ?? null;
    if (libraryId != null) getLibrary(libraryId);
    const rawLimit = c.req.query("limit");
    const rawOffset = c.req.query("offset");
    const limit = Math.min(Math.max(Number(rawLimit ?? "50") || 50, 1), PAPER_LIST_MAX_LIMIT);
    const offset = Math.max(Number(rawOffset ?? "0") || 0, 0);
    const sortByRaw = c.req.query("sortBy");
    const sortBy =
      sortByRaw === "addedAt" ||
      sortByRaw === "title" ||
      sortByRaw === "year" ||
      sortByRaw === "citationCount" ||
      sortByRaw === "impactFactor" ||
      sortByRaw === "relevance"
        ? sortByRaw
        : "addedAt";
    const sortDir = c.req.query("sortDir") === "asc" ? "asc" : "desc";
    const fullTextRaw = c.req.query("fullText");
    const payload: PaperListResponse = listLibraryPapersPage(libraryId, {
      q: c.req.query("q"),
      fullText: fullTextRaw == null ? undefined : fullTextRaw === "true",
      sortBy,
      sortDir,
      limit,
      offset,
    });
    return c.json(payload);
  },
);

/** GET /api/papers/stats — corpus overview + source breakdown */
papersRoute.get(
  "/stats",
  describeRoute({
    tags: ["Papers"],
    summary: "论文统计（语料概览 + 来源分布）",
    responses: { 200: { description: "overview + sources" } },
  }),
  (c) => {
    const libraryId = c.req.query("libraryId") ?? null;
    const overview = getCorpusOverview(libraryId);
    const sources = getPaperSourceBreakdown(libraryId);
    const payload: PaperStatsResponse = { overview, sources };
    return c.json(payload);
  },
);

/** GET /api/papers/:id/references — shared citation-graph lookup with provider fallback */
papersRoute.get(
  "/:id/references",
  describeRoute({
    tags: ["Papers"],
    summary: "Get paper references or citations",
    responses: {
      200: { description: "Reference list" },
      400: { description: "No DOI or S2 ID available" },
      404: { description: "Paper not found" },
    },
  }),
  async (c) => {
    const paperId = c.req.param("id");
    const rawDirection = c.req.query("direction") ?? "references";
    const direction = rawDirection === "citations" ? ("citations" as const) : ("references" as const);
    const rawLimit = Number(c.req.query("limit") ?? "20");
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20;

    const norms =
      direction === "references"
        ? await getPaperReferences(paperId, limit, c.req.raw.signal)
        : await getPaperCitations(paperId, limit, c.req.raw.signal);
    const cached = cacheCandidates(norms);
    const inCorpus = findCorpusMatches(norms);
    const papers = [...cached.entries()].map(([candidateId, norm]) => ({
      candidateId,
      inCorpus: inCorpus.get(norm) ?? null,
      doi: norm.doi,
      s2Id: norm.s2Id,
      title: norm.title,
      authors: norm.authors,
      year: norm.year,
      journal: norm.journal,
      citationCount: norm.citationCount,
      sources: norm.sources,
      isOpenAccess: norm.isOpenAccess ?? false,
      abstract: norm.abstract,
    }));
    return c.json({ papers });
  },
);

/** GET /api/papers/:id/similar — find semantically similar papers via S2 */
papersRoute.get(
  "/:id/similar",
  describeRoute({
    tags: ["Papers"],
    summary: "Find similar papers via S2 recommendations",
    responses: {
      200: { description: "Similar papers" },
      400: { description: "No S2 ID available" },
    },
  }),
  async (c) => {
    const paperId = c.req.param("id");
    const rawLimit = Number(c.req.query("limit") ?? "10");
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 10;

    const s2Id = getWorkS2Id(paperId);
    if (s2Id == null) throw noLookupIdentifier(paperId, "similar papers");

    const apiKey = searchProviderConfig("semantic_scholar")?.apiKey;

    const recs = await getS2Recommendations([s2Id], [], limit, apiKey);
    const norms = recs.map((p) => normalizeS2Paper(p));
    const cached = cacheCandidates(norms);
    const inCorpus = findCorpusMatches(norms);
    const papers = [...cached.entries()].map(([candidateId, norm]) => ({
      candidateId,
      inCorpus: inCorpus.get(norm) ?? null,
      doi: norm.doi,
      s2Id: norm.s2Id,
      title: norm.title,
      authors: norm.authors,
      year: norm.year,
      journal: norm.journal,
      citationCount: norm.citationCount,
      isOpenAccess: norm.isOpenAccess ?? false,
      abstract: norm.abstract,
    }));
    return c.json({ papers });
  },
);

/** GET /api/papers/:id/pdf — local PDF bytes when available */
papersRoute.get(
  "/:id/pdf",
  describeRoute({
    tags: ["Papers"],
    summary: "Serve the local PDF for a paper when available",
    responses: {
      200: { description: "PDF bytes" },
      404: { description: "Paper or local PDF not found" },
    },
  }),
  (c) => {
    const paperId = c.req.param("id");
    const libraryId = c.req.query("libraryId") ?? null;
    const resource = getPaperFileResource(paperId, libraryId);
    if (resource == null) throw new NotFoundError(`Paper not found: ${paperId}`);

    const location = resource.fileLocation;
    if (!isLocalPdfLocation(location)) {
      throw new NotFoundError(`No local PDF available for paper: ${paperId}`);
    }

    const absPath = fromStoredLocation(location);
    if (absPath == null) throw new NotFoundError(`No local PDF available for paper: ${paperId}`);
    const rel = relative(DATA_ROOT, absPath);
    if (rel.startsWith("..") || rel.includes("..")) {
      throw new NotFoundError(`No local PDF available for paper: ${paperId}`);
    }
    if (!existsSync(absPath)) throw new NotFoundError(`Local PDF not found for paper: ${paperId}`);

    return fileResponse(c, absPath, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${paperId}.pdf"`,
    });
  },
);

/** GET /api/papers/:id — single paper metadata */
papersRoute.get(
  "/:id",
  describeRoute({
    tags: ["Papers"],
    summary: "获取单篇论文元数据",
    responses: {
      200: { description: "论文元数据" },
      404: { description: "论文不存在" },
    },
  }),
  (c) => {
    const paperId = c.req.param("id");
    const libraryId = c.req.query("libraryId") ?? null;
    const paper = getPaperMetadata(paperId, libraryId);
    if (paper == null) throw new NotFoundError(`Paper not found: ${paperId}`);
    const payload: PaperMetadata = { ...paper, libraryIds: getPaperLibraryIds(paperId) };
    return c.json(payload);
  },
);

/** POST /api/papers/remove — remove paper from library */
papersRoute.post(
  "/remove",
  describeRoute({
    tags: ["Papers"],
    summary: "从 library 中移除论文",
    responses: {
      200: { description: "已移除" },
      404: { description: "论文不存在" },
    },
  }),
  zValidator("json", removePaperBodySchema),
  (c) => {
    const body = c.req.valid("json");
    const libraryId = body.libraryId;
    const paper = getPaperMetadata(body.paperId, libraryId);
    if (paper == null) throw new NotFoundError(`Paper not found: ${body.paperId}`);
    removePaperFromLibrary(body.paperId, libraryId);
    const payload: RemovePaperResponse = { removed: body.paperId, libraryIds: getPaperLibraryIds(body.paperId) };
    return c.json(payload);
  },
);

/** POST /api/papers/ingest — ingest candidates from search cache */
papersRoute.post(
  "/ingest",
  describeRoute({
    tags: ["Papers"],
    summary: "Ingest candidate papers by candidateId (from search/references/similar results)",
    responses: {
      200: { description: "Ingestion result" },
      400: { description: "Invalid candidate IDs" },
    },
  }),
  zValidator("json", mcpIngestPapersSchema),
  async (c) => {
    checkHealth("embedding");
    const body = c.req.valid("json");
    const libraryId = getLibrary(body.libraryId).id;

    const papers: NormalizedPaper[] = [];
    const notFound: string[] = [];
    // Failures come back as doi/title only, so two DOI-less papers with the same title share a key;
    // every candidate behind that key is reported rather than silently picking one.
    const candidateIdsByKey = new Map<string, string[]>();
    for (const candidateId of body.candidateIds) {
      const paper = getCachedCandidate(candidateId);
      if (paper != null) {
        papers.push(paper);
        const key = paper.doi ?? paper.title;
        candidateIdsByKey.set(key, [...(candidateIdsByKey.get(key) ?? []), candidateId]);
      } else {
        notFound.push(candidateId);
      }
    }

    if (papers.length === 0) {
      return c.json({
        ingested: [],
        alreadyExisted: [],
        abstractOnly: [],
        notFound,
        failed: [],
        message: "No candidates found. Use search_online or get_references first to get candidateIds.",
      });
    }

    const startedAt = Date.now();
    const taskId = `mcp-ingest:${randomUUID()}`;
    initRunMetrics(taskId);
    const counts: IngestCounts = {
      total: papers.length,
      ingested: 0,
      failed: 0,
      papers: [],
      libraryId,
    };
    let caughtError: unknown = null;
    let result: Awaited<ReturnType<typeof ingestPapers>>;
    try {
      result = await runWithLogContext({ taskId }, () => ingestPapers(papers, libraryId, undefined, c.req.raw.signal));
      counts.ingested = result.ingested.length + result.skipped.length;
      counts.failed = result.failed.length;
      for (const f of result.failed) {
        counts.papers.push({ doi: f.doi ?? undefined, status: "failed", error: f.reason });
      }
      if (result.embedFailed === true) {
        log.warn({ module: "Library" }, `ingest embed failed: ${result.embedError}`);
      }
    } catch (err) {
      caughtError = err;
      throw err;
    } finally {
      ingestSettled("mcp", counts, taskId)(caughtError, Date.now() - startedAt);
    }

    const allIds = [...result.ingested, ...result.skipped];
    const metaMap = batchGetPaperSummaries(allIds);
    const ingestedMeta = result.ingested.map((id) => metaMap.get(id)).filter((m) => m != null);
    const skippedMeta = result.skipped.map((id) => metaMap.get(id)).filter((m) => m != null);

    return c.json({
      ingested: ingestedMeta.map((p) => ({
        paperId: p.paperId,
        title: p.title,
        fullText: p.fullTextAvailable,
      })),
      alreadyExisted: skippedMeta.map((p) => ({
        paperId: p.paperId,
        title: p.title,
        fullText: p.fullTextAvailable,
      })),
      abstractOnly: result.abstractOnly.map((p) => ({
        paperId: p.workId,
        title: p.title,
        doi: p.doi,
        reason: p.reason,
      })),
      notFound,
      failed: result.failed.map((f) => {
        const cids = candidateIdsByKey.get(f.doi ?? f.title);
        return `[${cids?.join("|") ?? "?"}] "${f.title}" — ${f.reason}`;
      }),
      embedFailed: result.embedFailed === true ? (result.embedError ?? "Embedding failed") : undefined,
    });
  },
);

/** POST /api/papers/read — read paper chunks by range */
papersRoute.post(
  "/read",
  describeRoute({
    tags: ["Papers"],
    summary: "Read paper content by chunk range",
    responses: {
      200: { description: "Paper chunks" },
      400: { description: "Invalid range or abstract-only paper" },
    },
  }),
  zValidator("json", mcpReadPaperSchema),
  async (c) => {
    const body = c.req.valid("json");
    const libraryId = body.libraryId ?? null;
    if (getPaperMetadata(body.paperId, libraryId)?.fulltextSource === "abstract_only") {
      throw new BadRequestError(
        "This paper is abstract-only: no article body is indexed. Use get_paper_details to read the retained abstract and metadata.",
      );
    }
    const rows = readPaperChunks([body.paperId], 20, body.startChunk, body.endChunk, libraryId ?? undefined);
    const workIds = [...new Set(rows.map((r) => r.workId).filter((id): id is string => id != null))];
    const metaMap = batchGetPaperSummaries(workIds);
    const chunks: PaperReadResponse["chunks"] = rows.map((r) => {
      const meta = r.workId != null ? metaMap.get(r.workId) : undefined;
      // Stored views carry the "Title > Section: " retrieval header; readers get the section and the passage.
      const { section, body } = splitContextPrefix(r.content, meta?.title ?? r.workTitle);
      return {
        objectId: r.objectId,
        paperId: r.workId ?? "",
        chunkIndex: r.chunkIndex,
        section,
        content: body,
        objectType: r.objectType,
        paperTitle: meta?.title ?? r.workTitle ?? "Untitled",
        authors: meta?.authors ?? [],
        journal: meta?.journal ?? r.workJournal ?? "",
        year: meta?.year ?? r.workYear ?? 0,
        doi: meta?.doi ?? r.workDoi ?? null,
      };
    });
    return c.json({ chunks });
  },
);

/** POST /api/papers/add-to-library — tag an existing paper into a library */
papersRoute.post(
  "/add-to-library",
  describeRoute({
    tags: ["Papers"],
    summary: "Tag an existing paper into a library (no data copy)",
    responses: {
      200: { description: "Paper tagged; added is false when the library already held it" },
      404: { description: "Paper not found" },
    },
  }),
  zValidator(
    "json",
    z.object({
      paperId: z.string().min(1),
      libraryId: libraryTargetSchema,
    }),
  ),
  (c) => {
    const body = c.req.valid("json");
    const libraryId = getLibrary(body.libraryId).id;
    const added = addPaperToLibrary(body.paperId, libraryId);
    return c.json({ tagged: body.paperId, libraryId, added });
  },
);

/**
 * POST /api/papers/upload — upload PDFs and ingest via pipeline (background task).
 *
 * Files are saved to disk synchronously. Ingestion runs in the background.
 * Returns SSE stream with progress events. Survives page refresh —
 * reconnect via GET /api/papers/tasks/:id/stream.
 */
papersRoute.post(
  "/upload",
  describeRoute({
    tags: ["Papers"],
    summary: "上传 PDF 并触发后台 ingestion（返回 SSE 进度流）",
    description: "multipart/form-data：字段 file（可多个）与必填的 libraryId（论文加入的库）。断开不取消。",
    responses: {
      200: {
        description: "SSE event stream (progress → upload_result → done)",
        content: { "text/event-stream": {} },
      },
      400: { description: "未上传 PDF 文件" },
    },
  }),
  async (c) => {
    const formData = await c.req.formData();
    const libraryEntry = formData.get("libraryId");
    if (typeof libraryEntry !== "string" || libraryEntry.trim().length === 0) {
      throw new BadRequestError("libraryId is required: the library the uploaded papers go to");
    }
    const libraryId = getLibrary(libraryEntry.trim()).id;
    const allEntries = formData.getAll("file");
    const files: File[] = [];
    for (const entry of allEntries) {
      if (typeof entry !== "string" && "name" in entry && isPdfFileName(entry.name)) {
        files.push(entry as File);
      }
    }

    if (files.length === 0) {
      throw new BadRequestError("No PDF files uploaded");
    }
    if (files.length > 50) {
      throw new BadRequestError("Too many files (max 50 per upload)");
    }
    const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100 MB
    for (const file of files) {
      if (file.size > MAX_FILE_SIZE) {
        throw new BadRequestError(`File "${file.name}" exceeds 100 MB limit`);
      }
    }

    if (!existsSync(STAGING_DIRS.upload)) mkdirSync(STAGING_DIRS.upload, { recursive: true });

    // Save files to disk BEFORE entering background task (formData is request-scoped)
    const items = await Promise.all(
      files.map(async (file) => {
        const workId = crypto.randomUUID();
        const savePath = join(STAGING_DIRS.upload, `${workId}-${basename(file.name)}`);
        await writeFile(savePath, Buffer.from(await file.arrayBuffer()));
        return {
          input: { workId, pdfPath: savePath, sourceMode: "local" as const },
          label: basename(file.name),
        };
      }),
    );

    const taskId = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    logOperation("Ingestion", "start", { taskId, fileCount: files.length, libraryId });

    // Run ingestion in background
    const counts: IngestCounts = {
      total: items.length,
      ingested: 0,
      abstractOnly: 0,
      failed: 0,
      papers: [],
      libraryId,
    };
    const ingest = async (write: SseWriter, signal: AbortSignal) =>
      runWithLogContext({ taskId, libraryId }, async () => {
        write("status", { step: "ingesting", detail: `Processing ${items.length} PDF(s)`, taskId });

        const progress = createProgressReporter({
          sseWriter: write,
          sseLevel: "paper",
        });

        const results = await runIngestionPipeline(items, { libraryId, signal, progress });

        const summary = {
          total: results.length,
          ingested: results.filter((r) => r.status === "ingested").length,
          duplicates: results.filter((r) => r.status === "duplicate").length,
          failed: results.filter((r) => r.status === "failed").length,
          abstractOnly: results.filter((r) => r.status === "abstract-only").length,
          cancelled: results.filter((r) => r.status === "cancelled").length,
        };

        if (summary.failed > 0) {
          logOperation("Ingestion", "error", summary);
        } else {
          logOperation("Ingestion", "success", summary);
        }

        counts.ingested = summary.ingested;
        counts.abstractOnly = summary.abstractOnly;
        counts.failed = summary.failed;
        counts.papers = results.map((r, i) => ({
          file: items[i]?.label,
          title: r.title,
          status: r.status,
          ...(r.error != null && { error: r.error }),
        }));

        const payload: UploadResultEvent = { ...summary, results };
        write("upload_result", payload);
      });
    initRunMetrics(taskId);
    for (const item of items) recordRunPath(taskId, item.label);
    startBackgroundTask(taskId, ingest, { onSettled: ingestSettled("upload", counts, taskId) });

    // Return SSE as first observer
    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      (write) => {
        observerWrite = write;
        write("status", { step: "init", detail: "Upload started", taskId });
        attachObserver(taskId, write);
      },
      () => {
        if (observerWrite != null) detachObserver(taskId, observerWrite);
      },
    );
  },
);

/** GET /api/papers/tasks/:id/stream — Reconnect to a running upload task */
papersRoute.get(
  "/tasks/:id/stream",
  describeRoute({
    tags: ["Papers"],
    summary: "重连到上传/导入任务的 SSE 流",
    responses: {
      200: { description: "SSE event stream", content: { "text/event-stream": {} } },
      404: { description: "任务不存在" },
    },
  }),
  (c) => {
    const taskId = c.req.param("id");
    if (!isTaskKnown(taskId)) throw new NotFoundError(`Task not found: ${taskId}`);

    let observerWrite: SseWriter | undefined;
    return createObserverSseResponse(
      c,
      (write) => {
        observerWrite = write;
        // attachObserver handles both running (compacted replay + live attach)
        // and completed tasks (replays compacted log then sends "done")
        attachObserver(taskId, write);
      },
      () => {
        if (observerWrite != null) detachObserver(taskId, observerWrite);
      },
    );
  },
);

/** POST /api/papers/tasks/:id/cancel — Cancel a running upload task */
papersRoute.post(
  "/tasks/:id/cancel",
  describeRoute({
    tags: ["Papers"],
    summary: "取消运行中的上传任务",
    responses: {
      204: { description: "已取消" },
      404: { description: "任务不存在或已完成" },
    },
  }),
  (c) => {
    const taskId = c.req.param("id");
    if (!cancelTask(taskId)) throw new NotFoundError(`Task not found or already completed: ${taskId}`);
    return c.body(null, 204);
  },
);
