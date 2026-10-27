import { i18n } from "@/lib/i18n";
import { asRecord } from "@/lib/records";
import { progressCodeSchema, type ProgressCode } from "../../../src/Types/Progress";

const PROGRESS_KEYS: Record<ProgressCode, string> = {
  planning: "progress.planning",
  local_search: "progress.localSearch",
  online_search: "progress.onlineSearch",
  new_papers_search: "progress.newPapersSearch",
  reranking: "progress.reranking",
  evidence: "progress.evidence",
  answering: "progress.answering",
  provider_results: "progress.providerResults",
  provider_failed: "progress.providerFailed",
  fulltext_extracting: "progress.fulltextExtracting",
  pdf_ocr: "progress.pdfOcr",
  step_waiting: "progress.stepWaiting",
  step_processing: "progress.stepProcessing",
  step_done: "progress.stepDone",
  step_failed: "progress.stepFailed",
  abstract_only: "progress.abstractOnly",
  duplicate: "progress.duplicate",
  ingested: "progress.ingested",
  ingest_failed: "progress.ingestFailed",
};

/** The event's own words: from its code when the client knows it, else the server's message. */
function progressMessage(data: Record<string, unknown>): string {
  const code = progressCodeSchema.safeParse(data.code);
  if (code.success) return i18n.t(PROGRESS_KEYS[code.data], { ...asRecord(data.metrics), error: data.error });
  return typeof data.message === "string" ? data.message : "";
}

/**
 * Human-readable line for a progress event. Provider/tool/paper events carry the same generic
 * message ("+38 papers") across many sources, so prefix with the source label that distinguishes
 * them — otherwise the live log shows a column of identical, contextless lines.
 */
export function formatProgressDetail(data: Record<string, unknown>): string {
  const message = progressMessage(data);
  const label =
    typeof data.provider === "string" && data.provider.length > 0
      ? data.provider
      : typeof data.toolName === "string" && data.toolName.length > 0
        ? data.toolName
        : typeof data.paperTitle === "string" && data.paperTitle.length > 0
          ? data.paperTitle
          : "";
  return label.length > 0 && message.length > 0 ? `${label}: ${message}` : message;
}
