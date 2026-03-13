import { searchAcademicDatabases, type NormalizedPaper } from "@/Services/Online/SearchDispatch";
import { downloadPdf } from "@/Services/Ingestion/DownloadDispatch";
import { resolvePdfUrl } from "@/Services/Online/PdfSourceDispatch";
import { llmFilterPapers } from "@/Services/Online/OnlineFilter";
import { headCheckPdfUrl } from "@/Providers/Download/FetchDownload";
import {
  ingestPaperCore,
  batchEmbedChunk,
  cleanupFailedWork,
  type PendingEmbedding,
} from "@/Services/Ingestion/Ingestion";
import { getSettings } from "@/Services/Settings";
import { db } from "@/DB/Client";
import { works } from "@/DB/Schema";
import type { QueryPlan, QueryFilters, SseEventType, MetadataFallback, OnlineSearchResult } from "@/Types/Query";
import { mkdirSync, existsSync } from "node:fs";
import { eq } from "drizzle-orm";

type SseWriter = (event: SseEventType, data: unknown) => void;

const TARGET_INGESTED = 5;
const INITIAL_CONCURRENCY = 3;
const MAX_CONCURRENCY = 6;
const STALL_THRESHOLD_MS = 15_000;
const STALL_CHECK_MS = 5_000;
const EMBED_FLUSH_SIZE = 64;
const METADATA_FALLBACK_TOP_N = 5;

/**
 * 3-stage pipeline: Download → OCR+SQLite → Embedding (cross-paper batched).
 * Stages overlap: while paper 1 is OCR'ing, paper 2 downloads;
 * embedding fires as soon as EMBED_FLUSH_SIZE candidates accumulate.
 */
export async function onlineSearch(
  plan: QueryPlan,
  filters: QueryFilters | undefined,
  write: SseWriter,
): Promise<OnlineSearchResult> {
  const settings = getSettings();
  const { onlineSearch: config } = settings;

  // ① Search
  write("status", { step: "online_search", detail: "Searching academic databases" });
  const papers = await searchAcademicDatabases(
    config.searchProviders,
    plan,
    config.maxResults,
    config.overFetchMultiplier,
    filters,
    (msg) => write("status", { step: "degradation", detail: msg }),
  );
  write("status", { step: "online_search", detail: `Found ${papers.length} unique papers` });
  if (papers.length === 0) return { ingested: [], metadataFallbacks: [] };

  // ② LLM pre-filter
  write("status", { step: "online_search", detail: "LLM filtering for relevance" });
  const ranked = await llmFilterPapers(papers, plan, settings.llm.classifier);
  write("status", {
    step: "downloading",
    detail: `Pipeline: target ${TARGET_INGESTED}, candidates ${ranked.length}`,
  });

  // ③ 3-stage pipelined download+OCR+embed
  const onlineDir = "data/papers/online";
  if (!existsSync(onlineDir)) mkdirSync(onlineDir, { recursive: true });

  const pipelineStart = Date.now();
  const ingested: string[] = [];
  const embedAccumulator: PendingEmbedding[] = [];
  const downloadedFiles: { workId: string; path: string }[] = [];
  let nextIdx = 0;
  let workersFinished = false;
  let skipCount = 0;
  let failCount = 0;
  let lastProgressTime = Date.now();
  const metadataFallbacks: MetadataFallback[] = [];

  const elapsed = () => `${((Date.now() - pipelineStart) / 1000).toFixed(1)}s`;

  const notifyDegradation = (msg: string): void => {
    write("status", { step: "degradation", detail: msg });
  };

  // --- Stage 1+2: Download → OCR+SQLite (per worker, no embedding) ---
  async function worker(workerId: number): Promise<void> {
    while (ingested.length < TARGET_INGESTED && nextIdx < ranked.length) {
      const idx = nextIdx++;
      const paper = ranked[idx];
      if (paper === undefined) continue;

      try {
        // Early DOI dedup: skip papers already in corpus
        if (paper.doi !== null) {
          const existing = db.select({ id: works.id }).from(works).where(eq(works.doi, paper.doi)).get();
          if (existing !== undefined) {
            skipCount++;
            lastProgressTime = Date.now();
            console.log(`[W${workerId}][${elapsed()}] Skip #${idx + 1} (DOI in DB): ${paper.title.slice(0, 50)}`);
            write("status", { step: "downloading", detail: `Already in library: ${paper.title.slice(0, 60)}` });
            continue;
          }
        }

        // Download
        const tUrlStart = Date.now();
        const pdfUrl = await resolvePdfUrl(paper, config.pdfSourceProviders);
        if (pdfUrl === null) {
          skipCount++;
          lastProgressTime = Date.now();
          collectFallback(idx, paper);
          console.log(`[W${workerId}][${elapsed()}] Skip #${idx + 1} (no PDF URL): ${paper.title.slice(0, 50)}`);
          continue;
        }
        const tUrl = Date.now() - tUrlStart;

        // HEAD check: skip if URL serves HTML instead of PDF
        const isLikelyPdf = await headCheckPdfUrl(pdfUrl);
        if (!isLikelyPdf) {
          skipCount++;
          lastProgressTime = Date.now();
          collectFallback(idx, paper);
          console.log(`[W${workerId}][${elapsed()}] Skip #${idx + 1} (HEAD: not PDF): ${paper.title.slice(0, 50)}`);
          notifyDegradation(`Skipped non-PDF URL: ${paper.title.slice(0, 50)}`);
          continue;
        }

        const workId = `online-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const savePath = `${onlineDir}/${workId}.pdf`;
        downloadedFiles.push({ workId, path: savePath });

        const tDlStart = Date.now();
        await downloadPdf(pdfUrl, savePath, config.downloadProviders);
        const tDl = Date.now() - tDlStart;

        // OCR + SQLite (no embedding)
        const tOcrStart = Date.now();
        const result = await ingestPaperCore(
          {
            workId,
            pdfPath: savePath,
            sourceMode: "online",
            metadata: {
              title: paper.title,
              doi: paper.doi ?? undefined,
              authors: paper.authors,
              year: paper.year ?? undefined,
              journal: paper.journal ?? undefined,
              pdfUrl,
            },
          },
          notifyDegradation,
        );
        const tOcr = Date.now() - tOcrStart;

        lastProgressTime = Date.now();

        if (result.isDuplicate) {
          console.log(`[W${workerId}][${elapsed()}] Dup #${idx + 1}: ${paper.title.slice(0, 50)}`);
          continue;
        }

        // Push embedding candidates to shared accumulator
        embedAccumulator.push(...result.pendingEmbeddings);
        ingested.push(workId);

        console.log(
          `[W${workerId}][${elapsed()}] OK #${idx + 1} "${paper.title.slice(0, 40)}" ` +
            `url=${tUrl}ms dl=${tDl}ms ocr=${tOcr}ms (${Object.entries(result.timings)
              .map(([k, v]) => `${k}=${v}`)
              .join(" ")}) ` +
            `embeds=${result.pendingEmbeddings.length} [${ingested.length}/${TARGET_INGESTED}]`,
        );
        write("status", { step: "downloading", detail: `Processed: ${paper.title.slice(0, 60)}` });
      } catch (err) {
        failCount++;
        lastProgressTime = Date.now();
        collectFallback(idx, paper);
        const e = err as Error;
        const cause = e.cause instanceof Error ? ` ← ${e.cause.message}` : "";
        console.warn(
          `[W${workerId}][${elapsed()}] FAIL #${idx + 1} "${paper.title.slice(0, 50)}"\n` +
            `  error: ${e.message}${cause}\n` +
            `  doi=${paper.doi ?? "—"} pdfUrl=${paper.pdfUrl?.slice(0, 80) ?? "—"}`,
        );
      }
    }
  }

  function collectFallback(idx: number, paper: NormalizedPaper): void {
    if (idx >= METADATA_FALLBACK_TOP_N) return;
    if (paper.abstract === null || paper.abstract.length === 0) return;
    metadataFallbacks.push({
      title: paper.title,
      abstract: paper.abstract,
      authors: paper.authors,
      year: paper.year,
      journal: paper.journal,
      doi: paper.doi,
      rank: idx + 1,
    });
  }

  // --- Stage 3: Embed flusher (runs concurrently, batches across papers) ---
  async function embedFlusher(): Promise<void> {
    let totalEmbedded = 0;

    // Phase 1: process full batches while workers are still running
    while (!workersFinished) {
      if (embedAccumulator.length >= EMBED_FLUSH_SIZE) {
        const batch = embedAccumulator.splice(0, EMBED_FLUSH_SIZE);
        const t = Date.now();
        await batchEmbedChunk(batch);
        totalEmbedded += batch.length;
        console.log(`[Pipeline] Embed flush: ${batch.length} in ${Date.now() - t}ms (total: ${totalEmbedded})`);
      } else {
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    // Phase 2: workers done — drain all remaining items
    while (embedAccumulator.length > 0) {
      const size = Math.min(EMBED_FLUSH_SIZE, embedAccumulator.length);
      const batch = embedAccumulator.splice(0, size);
      const t = Date.now();
      await batchEmbedChunk(batch);
      totalEmbedded += batch.length;
      console.log(`[Pipeline] Embed drain: ${batch.length} in ${Date.now() - t}ms (total: ${totalEmbedded})`);
    }

    console.log(`[Pipeline] Embed complete: ${totalEmbedded} total`);
  }

  // --- Dynamic concurrency: spawn extra workers when pipeline stalls ---
  const workerPromises: Promise<void>[] = [];
  let nextWorkerId = 0;

  function spawnWorker(): void {
    const id = nextWorkerId++;
    workerPromises.push(worker(id));
  }

  // Start initial workers
  const initialCount = Math.min(INITIAL_CONCURRENCY, ranked.length);
  for (let i = 0; i < initialCount; i++) spawnWorker();

  const stallDetector = setInterval(() => {
    if (ingested.length >= TARGET_INGESTED) return;
    if (nextIdx >= ranked.length) return;
    if (nextWorkerId >= MAX_CONCURRENCY) return;

    const stallMs = Date.now() - lastProgressTime;
    if (stallMs >= STALL_THRESHOLD_MS) {
      console.log(
        `[Pipeline] Stall detected (${(stallMs / 1000).toFixed(1)}s no progress), ` +
          `spawning W${nextWorkerId} (workers: ${nextWorkerId + 1}/${MAX_CONCURRENCY})`,
      );
      spawnWorker();
      lastProgressTime = Date.now(); // prevent rapid-fire spawning
    }
  }, STALL_CHECK_MS);

  const embedDone = embedFlusher();

  // Await all workers including dynamically spawned ones
  let awaitedCount = 0;
  while (workerPromises.length > awaitedCount) {
    awaitedCount = workerPromises.length;
    await Promise.all(workerPromises);
  }
  clearInterval(stallDetector);
  workersFinished = true;
  await embedDone;

  // Cleanup: remove files + partial DB records for papers that failed to ingest
  const ingestedSet = new Set(ingested);
  for (const { workId: wid, path } of downloadedFiles) {
    if (!ingestedSet.has(wid)) {
      cleanupFailedWork(wid, path);
    }
  }

  console.log(
    `[Pipeline] Done in ${elapsed()} | ingested=${ingested.length}/${TARGET_INGESTED} ` +
      `failed=${failCount} skipped=${skipCount} cleaned=${downloadedFiles.length - ingested.length}`,
  );

  write("status", {
    step: "downloading",
    detail: `Ingested ${ingested.length}/${TARGET_INGESTED} target papers`,
  });
  return { ingested, metadataFallbacks };
}
