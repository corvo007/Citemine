import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { downloadUsingBrowser, targetSchema } from "./Bridge";
import { runIngestionPipeline, type PipelineResult } from "@/Services/Ingestion/IngestionPipeline";
import { addPaperToLibrary, getLibrary } from "@/Services/Library";
import { libraryTargetSchema } from "@/Types/Library";
import { discardStagedPdf, STAGING_DIRS } from "@/Services/Ingestion/ContentStore";
import { findReusableFullTextByDoi } from "@/Services/Ingestion/IngestionRepository";
import { resolveMetadataByDoi } from "@/Services/Ingestion/LocalMetadata";
import { normalizeDoiIdentity } from "@/Lib/Paper/DoiIdentity";
import { getSettings } from "@/Services/Settings";
import { extensionDownloadProviderSchema } from "@/Types/ProviderSettings";
import { cancelTask, startBackgroundTask } from "@/Lib/Pipeline/TaskRegistry";
import { initRunMetrics } from "@/Lib/Telemetry/RunAccumulator";
import { ingestSettled, type IngestCounts } from "@/Services/Telemetry/Runs";

export const browserRequestSchema = targetSchema.extend({
  /** The library the imported paper goes to; the popup sends the one the user picked. */
  libraryId: libraryTargetSchema,
});
export type BrowserRequest = z.infer<typeof browserRequestSchema>;
function connectorImportTaskId(id: string): string {
  return `connector-import:${id}`;
}

interface BrowserImportJob {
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
  createdAt: number;
}

const jobs = new Map<string, BrowserImportJob>();
export function getBrowserJob(id: string): BrowserImportJob | null {
  return jobs.get(id) ?? null;
}
export function cancelBrowserJob(id: string) {
  cancelTask(connectorImportTaskId(id));
}
export function startBrowserImport(request: BrowserRequest, preferredConnectorId?: string) {
  const libraryId = getLibrary(request.libraryId).id;
  for (const [id, job] of jobs)
    if (Date.now() - job.createdAt > 86400000 && !["downloading", "ingesting"].includes(job.state)) jobs.delete(id);
  if (jobs.size >= 500) throw new Error("Import history is full; restart CiteMine after pending tasks finish");
  const id = randomUUID(),
    started = Date.now();
  const job: BrowserImportJob = {
    id,
    state: "downloading",
    title: request.title,
    doi: request.doi,
    createdAt: started,
  };
  jobs.set(id, job);
  const staged = join(STAGING_DIRS.browser, id + ".pdf");
  const taskId = connectorImportTaskId(id);
  initRunMetrics(taskId);
  const counts: IngestCounts = { total: 1, ingested: 0, failed: 0, papers: [], libraryId };
  startBackgroundTask(
    taskId,
    async (_write, signal) => {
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
          counts.ingested = 1;
          counts.papers.push({ doi: job.doi, status: "duplicate" });
          return;
        }
        mkdirSync(STAGING_DIRS.browser, { recursive: true });
        // The same per-paper limit as Deep Research and online search: the download provider's setting.
        const provider = getSettings().onlineSearch.downloadProviders.find((p) => p.provider === "browser_extension");
        const timeoutMs =
          provider?.timeoutMs ?? extensionDownloadProviderSchema.parse({ provider: "browser_extension" }).timeoutMs;
        const receipt = await downloadUsingBrowser(request, staged, timeoutMs, signal, true, {
          preferredConnectorId,
        });
        if (!receipt.fullText) job.file = staged;
        job.acquisitionFormat = receipt.fullText ? "html" : "pdf";
        job.doi = receipt.doi ?? request.doi;
        job.title = receipt.title ?? request.title;
        job.elapsedMs = Date.now() - started;
        job.state = "ingesting";
        // The page names the DOI and title; authors, journal and the rest come from the registrars,
        // as they do for every other ingestion path.
        const resolved = job.doi == null ? null : await resolveMetadataByDoi(job.doi, signal);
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
                {
                  provider: `browser_extension:${job.acquisitionFormat}`,
                  success: true,
                  durationMs: receipt.elapsedMs,
                },
              ],
            },
          ],
          { libraryId, signal },
        );
        const result = job.result[0];
        if (result?.status === "ingested" || result?.status === "duplicate") {
          job.state = "done";
          counts.ingested = 1;
          counts.papers.push({ doi: job.doi, status: result.status });
        } else if (signal.aborted) {
          job.state = "cancelled";
        } else if (result?.status === "abstract-only") {
          job.state = "abstract-only";
          counts.papers.push({ doi: job.doi, status: "abstract-only" });
        } else {
          job.state = "failed";
          job.error = result?.error ?? "Paper was not saved to the library";
          counts.failed = 1;
          counts.papers.push({ doi: job.doi, status: "failed", error: job.error });
        }
      } catch (error) {
        job.state = signal.aborted ? "cancelled" : "failed";
        job.error = error instanceof Error ? error.message : String(error);
        if (!signal.aborted) {
          counts.failed = 1;
          counts.papers.push({ doi: job.doi, status: "failed", error: job.error });
        }
        throw error;
      } finally {
        discardStagedPdf(staged); // stopped or failed before ingestion took the PDF
      }
    },
    { buffer: false, onSettled: ingestSettled("browser_connector", counts, taskId) },
  );
  return { id };
}
