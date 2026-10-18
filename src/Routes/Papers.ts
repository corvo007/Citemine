import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import { zValidator } from "@/Lib/Validator";
import { getCurrentLibraryId } from "@/Services/Library";
import {
  listLibraryPapersPage,
  getPaperMetadata,
  getPaperFileResource,
  removePaperFromLibrary,
  getCorpusOverview,
  getPaperSourceBreakdown,
  readPaperChunks,
  batchGetPaperMetadata,
  getWorkS2Id,
  getCachedReferences,
  cacheReferences,
} from "@/Services/Library/PaperRepository";
import { cacheCandidates, getCachedCandidate, addPaperToLibrary, ingestPapers } from "@/Services/Library/Operations";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";
import { removePaperBodySchema } from "@/Types/Library";
import { mcpIngestPapersSchema, mcpReadPaperSchema } from "@/Types/MCP";
import { runIngestionPipeline } from "@/Services/Ingestion/IngestionPipeline";
import { BadRequestError, NotFoundError } from "@/Lib/ApiError";
import { logOperation } from "@/Lib/RequestLogger";
import { mkdirSync, existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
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
import { getSettings } from "@/Services/Settings";
import {
  getS2References,
  getS2Citations,
  getS2Recommendations,
  normalizeS2Paper,
} from "@/Providers/Search/SemanticScholar";
import { checkHealth } from "@/Lib/ServiceHealth";
import type {
  PaperListResponse,
  PaperReadResponse,
  PaperStatsResponse,
  RemovePaperResponse,
  UploadResultEvent,
} from "@/Types/Api";

const UPLOAD_DIR = join(DATA_DIR, "papers", "local");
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
    const libraryId = c.req.query("libraryId") ?? getCurrentLibraryId();
    const rawLimit = c.req.query("limit");
    const rawOffset = c.req.query("offset");
    const limit = Math.min(Math.max(Number(rawLimit ?? "50") || 50, 1), 200);
    const offset = Math.max(Number(rawOffset ?? "0") || 0, 0);
    const sortByRaw = c.req.query("sortBy");
    const sortBy =
      sortByRaw === "title" || sortByRaw === "year" || sortByRaw === "citationCount" || sortByRaw === "impactFactor"
        ? sortByRaw
        : "year";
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
    const libraryId = c.req.query("libraryId") ?? getCurrentLibraryId();
    const overview = getCorpusOverview(libraryId);
    const sources = getPaperSourceBreakdown(libraryId);
    const payload: PaperStatsResponse = { overview, sources };
    return c.json(payload);
  },
);

/** GET /api/papers/:id/references — get references or citations via S2 */
papersRoute.get(
  "/:id/references",
  describeRoute({
    tags: ["Papers"],
    summary: "Get paper references or citations",
    responses: {
      200: { description: "Reference list" },
      400: { description: "No S2 ID available" },
      404: { description: "Paper not found" },
    },
  }),
  async (c) => {
    const paperId = c.req.param("id");
    const rawDirection = c.req.query("direction") ?? "references";
    const direction = rawDirection === "citations" ? ("citations" as const) : ("references" as const);
    const rawLimit = Number(c.req.query("limit") ?? "20");
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20;

    if (direction === "references") {
      const cached = getCachedReferences(paperId);
      if (cached.length > 0) {
        const norms: NormalizedPaper[] = cached.slice(0, limit).map((r) => ({
          doi: r.citedDoi,
          s2Id: r.citedS2Id ?? undefined,
          title: r.citedTitle ?? "Untitled",
          authors: r.citedAuthors ?? [],
          year: r.citedYear,
          journal: r.citedJournal,
          citationCount: null,
          isRetracted: false,
          pdfUrl: null,
          landingPageUrl: null,
          publisherDomain: null,
          abstract: null,
          isOpenAccess: false,
        }));
        const candMap = cacheCandidates(norms);
        const papers = [...candMap.entries()].map(([candidateId, p]) => ({
          candidateId,
          doi: p.doi,
          s2Id: p.s2Id,
          title: p.title,
          authors: p.authors,
          year: p.year,
          journal: p.journal,
          citationCount: null,
          isOpenAccess: false,
          abstract: null,
        }));
        return c.json({ papers });
      }
    }

    const s2Id = getWorkS2Id(paperId);
    if (s2Id == null) {
      throw new BadRequestError(`Paper "${paperId}" has no Semantic Scholar ID or DOI — cannot look up references.`);
    }

    const s2Config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
    const apiKey = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;

    const s2Papers =
      direction === "references"
        ? await getS2References(s2Id, limit, apiKey)
        : await getS2Citations(s2Id, limit, apiKey);

    if (direction === "references" && s2Papers.length > 0) {
      cacheReferences(
        paperId,
        s2Papers.map((p, i) => ({
          refIndex: i,
          citedDoi: p.externalIds?.DOI ?? null,
          citedS2Id: p.paperId ?? null,
          citedTitle: p.title,
          citedAuthors: p.authors?.map((a) => a.name) ?? null,
          citedYear: p.year ?? null,
          citedJournal: p.journal?.name ?? null,
        })),
        "s2_api",
      );
    }

    const norms = s2Papers.map((p) => normalizeS2Paper(p));
    const cached = cacheCandidates(norms);
    const papers = [...cached.entries()].map(([candidateId, norm]) => ({
      candidateId,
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
    if (s2Id == null) {
      throw new BadRequestError(`Paper "${paperId}" has no Semantic Scholar ID or DOI — cannot find similar papers.`);
    }

    const s2Config = getSettings().onlineSearch.searchProviders.find((p) => p.provider === "semantic_scholar");
    const apiKey = s2Config != null && "apiKey" in s2Config ? s2Config.apiKey : undefined;

    const recs = await getS2Recommendations([s2Id], [], limit, apiKey);
    const norms = recs.map((p) => normalizeS2Paper(p));
    const cached = cacheCandidates(norms);
    const papers = [...cached.entries()].map(([candidateId, norm]) => ({
      candidateId,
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
  async (c) => {
    const paperId = c.req.param("id");
    const libraryId = c.req.query("libraryId") ?? getCurrentLibraryId();
    const resource = getPaperFileResource(paperId, libraryId);
    if (resource == null) throw new NotFoundError(`Paper not found: ${paperId}`);

    const location = resource.fileLocation;
    if (location.length === 0 || /^https?:\/\//i.test(location) || !location.toLowerCase().endsWith(".pdf")) {
      throw new NotFoundError(`No local PDF available for paper: ${paperId}`);
    }

    const absPath = resolve(location);
    const rel = relative(DATA_ROOT, absPath);
    if (rel.startsWith("..") || rel.includes("..")) {
      throw new NotFoundError(`No local PDF available for paper: ${paperId}`);
    }
    if (!existsSync(absPath)) throw new NotFoundError(`Local PDF not found for paper: ${paperId}`);

    const buffer = await readFile(absPath);
    return new Response(buffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${paperId}.pdf"`,
      },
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
    const libraryId = c.req.query("libraryId") ?? getCurrentLibraryId();
    const paper = getPaperMetadata(paperId, libraryId);
    if (paper == null) throw new NotFoundError(`Paper not found: ${paperId}`);
    return c.json(paper);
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
    const libraryId = body.libraryId ?? getCurrentLibraryId();
    const paper = getPaperMetadata(body.paperId, libraryId);
    if (paper == null) throw new NotFoundError(`Paper not found: ${body.paperId}`);
    removePaperFromLibrary(body.paperId, libraryId);
    const payload: RemovePaperResponse = { removed: body.paperId };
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
    const libraryId = body.libraryId ?? getCurrentLibraryId();

    const papers: NormalizedPaper[] = [];
    const notFound: string[] = [];
    const candidateIdMap = new Map<string, string>();
    for (const candidateId of body.candidateIds) {
      const paper = getCachedCandidate(candidateId);
      if (paper != null) {
        papers.push(paper);
        // TODO: doi??title key collides when two no-DOI papers share the same title (low freq, max 3 per call)
        candidateIdMap.set(paper.doi ?? paper.title, candidateId);
      } else {
        notFound.push(candidateId);
      }
    }

    if (papers.length === 0) {
      return c.json({
        ingested: [],
        alreadyExisted: [],
        notFound,
        failed: [],
        message: "No candidates found. Use search_online, get_references, or find_similar first to get candidateIds.",
      });
    }

    const result = await ingestPapers(papers, libraryId, undefined, c.req.raw.signal);
    if (result.embedFailed === true) {
      log.warn({ module: "Library" }, `ingest embed failed: ${result.embedError}`);
    }

    const allIds = [...result.ingested, ...result.skipped];
    const metaMap = batchGetPaperMetadata(allIds);
    const ingestedMeta = result.ingested.map((id) => metaMap.get(id)).filter((m) => m != null);
    const skippedMeta = result.skipped.map((id) => metaMap.get(id)).filter((m) => m != null);

    return c.json({
      ingested: ingestedMeta.map((p) => ({
        paperId: p.paperId,
        title: p.title,
        fullText: p.fullTextAvailable,
      })),
      alreadyExisted: skippedMeta.map((p) => `${p.paperId}: "${p.title}"`),
      notFound,
      failed: result.failed.map((f) => {
        const cid = candidateIdMap.get(f.doi ?? f.title);
        return `[${cid ?? "?"}] "${f.title}" — ${f.reason}`;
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
    const libraryId = body.libraryId ?? getCurrentLibraryId();
    if (getPaperMetadata(body.paperId, libraryId)?.fulltextSource === "abstract_only") {
      throw new BadRequestError(
        "This paper is abstract-only: no article body is indexed. Use get_paper_details to read the retained abstract and metadata.",
      );
    }
    const rows = readPaperChunks([body.paperId], 20, body.startChunk, body.endChunk, libraryId);
    const workIds = [...new Set(rows.map((r) => r.workId).filter((id): id is string => id != null))];
    const metaMap = batchGetPaperMetadata(workIds);
    const chunks: PaperReadResponse["chunks"] = rows.map((r) => {
      const meta = r.workId != null ? metaMap.get(r.workId) : undefined;
      return {
        objectId: r.objectId,
        paperId: r.workId ?? "",
        chunkIndex: r.chunkIndex,
        content: r.content,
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
      200: { description: "Paper tagged" },
      404: { description: "Paper not found" },
    },
  }),
  zValidator(
    "json",
    z.object({
      paperId: z.string().min(1),
      libraryId: z.string().optional(),
    }),
  ),
  (c) => {
    const body = c.req.valid("json");
    const libraryId = body.libraryId ?? getCurrentLibraryId();
    addPaperToLibrary(body.paperId, libraryId);
    return c.json({ tagged: body.paperId, libraryId });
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
    description: "multipart/form-data，字段名 file，支持多文件。断开不取消。",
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
    const libraryId =
      typeof libraryEntry === "string" && libraryEntry.trim().length > 0 ? libraryEntry.trim() : getCurrentLibraryId();
    const allEntries = formData.getAll("file");
    const files: File[] = [];
    for (const entry of allEntries) {
      if (typeof entry !== "string" && "name" in entry && entry.name.endsWith(".pdf")) {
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

    if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true });

    // Save files to disk BEFORE entering background task (formData is request-scoped)
    const items = await Promise.all(
      files.map(async (file) => {
        const workId = crypto.randomUUID();
        const savePath = `${UPLOAD_DIR}/${workId}-${basename(file.name)}`;
        await writeFile(savePath, Buffer.from(await file.arrayBuffer()));
        return {
          input: { workId, pdfPath: savePath, sourceMode: "local" as const },
        };
      }),
    );

    const taskId = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    logOperation("Ingestion", "start", { taskId, fileCount: files.length, libraryId });

    // Run ingestion in background
    startBackgroundTask(taskId, async (write, signal) =>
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
        };

        if (summary.failed > 0) {
          logOperation("Ingestion", "error", summary);
        } else {
          logOperation("Ingestion", "success", summary);
        }

        const payload: UploadResultEvent = { ...summary, results };
        write("upload_result", payload);
      }),
    );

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
        // attachObserver handles both running (attach + ring buffer replay)
        // and completed tasks (sends "done" directly)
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
