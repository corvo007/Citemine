import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DATA_DIR } from "@/DB/Client";
import { downloadUsingBrowser, targetSchema } from "./Bridge";
import { runIngestionPipeline, type PipelineResult } from "@/Services/Ingestion/IngestionPipeline";
import { addPaperToLibrary, getLibrary } from "@/Services/Library";
import { libraryTargetSchema } from "@/Types/Library";
import { computeFileHash, ensureContentAddressed } from "@/Services/Ingestion/ContentStore";
import { findReusableFullTextByDoi } from "@/Services/Ingestion/IngestionRepository";
import { resolveMetadataByDoi } from "@/Services/Ingestion/LocalMetadata";
import { normalizeDoiIdentity } from "@/Lib/DoiIdentity";

export const browserRequestSchema = targetSchema.extend({
  // Accept legacy explicit imports, but reject old download-only requests.
  ingest: z.literal(true).optional(),
  /** The library the imported paper goes to; the popup sends the one the user picked. */
  libraryId: libraryTargetSchema,
  timeoutMs: z.number().int().min(5000).max(300000).default(240000),
});
export type BrowserRequest = z.infer<typeof browserRequestSchema>;
const jobs = new Map<
  string,
  {
    id: string;
    state: string;
    title?: string;
    doi?: string;
    file?: string;
    elapsedMs?: number;
    downloadSkipped?: boolean;
    acquisitionFormat?: "html" | "pdf";
    error?: string;
    result?: PipelineResult[];
    controller: AbortController;
    createdAt: number;
  }
>();
export function getBrowserJob(id: string) {
  const job = jobs.get(id);
  if (!job) return null;
  const { controller: _controller, ...publicJob } = job;
  return publicJob;
}
export function cancelBrowserJob(id: string) {
  jobs.get(id)?.controller.abort();
}
export function startBrowserImport(request: BrowserRequest) {
  const libraryId = getLibrary(request.libraryId).id;
  for (const [id, job] of jobs)
    if (Date.now() - job.createdAt > 86400000 && !["downloading", "ingesting"].includes(job.state)) jobs.delete(id);
  if (jobs.size >= 500) throw new Error("Import history is full; restart CiteMine after pending tasks finish");
  const id = randomUUID(),
    controller = new AbortController(),
    started = Date.now();
  const job = {
    id,
    state: "downloading",
    title: request.title,
    doi: request.doi,
    controller,
    createdAt: started,
  } as NonNullable<ReturnType<typeof jobs.get>>;
  jobs.set(id, job);
  void (async () => {
    try {
      const doi = normalizeDoiIdentity(request.doi ?? request.articleUrl);
      const existing = doi == null ? undefined : findReusableFullTextByDoi(doi);
      if (existing != null) {
        addPaperToLibrary(existing.id, libraryId);
        job.result = [{ workId: existing.id, status: "duplicate", contentHash: existing.contentHash ?? undefined }];
        job.title = existing.title ?? request.title;
        job.doi = existing.doi ?? doi ?? undefined;
        job.downloadSkipped = true;
        job.elapsedMs = Date.now() - started;
        job.state = "done";
        return;
      }
      const dir = join(DATA_DIR, "browser-downloads");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, id + ".pdf");
      const receipt = await downloadUsingBrowser(request, file, request.timeoutMs, controller.signal, true);
      if (!receipt.fullText) job.file = ensureContentAddressed(file, await computeFileHash(file));
      job.acquisitionFormat = receipt.fullText ? "html" : "pdf";
      job.doi = receipt.doi ?? request.doi;
      job.title = receipt.title ?? request.title;
      job.elapsedMs = Date.now() - started;
      job.state = "ingesting";
      // The page names the DOI and title; authors, journal and the rest come from the registrars,
      // as they do for every other ingestion path.
      const resolved = job.doi == null ? null : await resolveMetadataByDoi(job.doi, controller.signal);
      job.result = await runIngestionPipeline(
        [
          {
            input: {
              workId: `browser-${id}`,
              pdfPath: job.file ?? "",
              sourceMode: "online",
              metadata: {
                ...resolved,
                doi: job.doi,
                title: job.title ?? resolved?.title,
                landingPageUrl: receipt.articleUrl,
              },
            },
            fullText: receipt.fullText,
            fulltextSource: receipt.fullText ? "html_api" : "pdf_ocr",
            acquisitionTrace: [
              { provider: `browser_extension:${job.acquisitionFormat}`, success: true, durationMs: receipt.elapsedMs },
            ],
          },
        ],
        { libraryId, signal: controller.signal },
      );
      const result = job.result[0];
      if (result?.status === "ingested" || result?.status === "duplicate") job.state = "done";
      else if (controller.signal.aborted) job.state = "cancelled";
      else if (result?.status === "abstract-only") job.state = "abstract-only";
      else {
        job.state = "failed";
        job.error = result?.error ?? "Paper was not saved to the library";
      }
    } catch (error) {
      job.state = controller.signal.aborted ? "cancelled" : "failed";
      job.error = error instanceof Error ? error.message : String(error);
    }
  })();
  return { id };
}
