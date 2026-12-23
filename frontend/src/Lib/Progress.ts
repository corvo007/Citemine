import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { progressStrings } from "@/Lib/I18n/Progress";
import { asRecord } from "@/Lib/Records";
import { progressCodeSchema, type ProgressCode } from "@/Types/Progress";

/** Format only when rendering; stored log lines use the message helpers above. */
export function formatProgressDetail(data: Record<string, unknown>): string {
  return messageText(progressDetailMessage(data));
}

export function formatStatusDetail(data: Record<string, unknown>): string | null {
  const message = statusDetailMessage(data);
  return message == null ? null : messageText(message);
}

const PROGRESS_KEYS: Record<ProgressCode, string> = {
  planning: "progress.planning",
  local_search: "progress.localSearch",
  online_search: "progress.onlineSearch",
  new_papers_search: "progress.newPapersSearch",
  reranking: "progress.reranking",
  evidence: "progress.evidence",
  answering: "progress.answering",
  explaining: "progress.explaining",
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
  pdf_unreadable: "progress.pdfUnreadable",
  ingest_cancelled: "progress.ingestCancelled",
  papers_ingested: "progress.papersIngested",
  embedding_done: "progress.embeddingDone",
  embedding_failed: "progress.embeddingFailed",
  vectors_withdrawn: "progress.vectorsWithdrawn",
  keyword_only_index_mismatch: "progress.keywordOnlyIndexMismatch",
  query_embedding_failed: "progress.queryEmbeddingFailed",
  vector_search_failed: "progress.vectorSearchFailed",
  keyword_search_failed: "progress.keywordSearchFailed",
  expanded_vector_search_skipped: "progress.expandedVectorSearchSkipped",
  reranker_unavailable: "progress.rerankerUnavailable",
  online_reranker_failed: "progress.onlineRerankerFailed",
  quality_filter_relaxed: "progress.qualityFilterRelaxed",
  quality_filter_removed: "progress.qualityFilterRemoved",
  no_results_after_relaxation: "progress.noResultsAfterRelaxation",
  source_partial_failure: "progress.sourcePartialFailure",
  source_failed: "progress.sourceFailed",
  source_timed_out: "progress.sourceTimedOut",
  search_deadline: "progress.searchDeadline",
  online_quality_relaxed: "progress.onlineQualityRelaxed",
  online_citation_relaxed: "progress.onlineCitationRelaxed",
  online_filters_empty: "progress.onlineFiltersEmpty",
  ocr_all_failed: "progress.ocrAllFailed",
  ocr_fallback: "progress.ocrFallback",
  ocr_provider_failed: "progress.ocrProviderFailed",
  evidence_rationale_unavailable: "progress.evidenceRationaleUnavailable",
  evidence_rationale_failed: "progress.evidenceRationaleFailed",
  evidence_rationale_timed_out: "progress.evidenceRationaleTimedOut",
  answer_truncated: "progress.answerTruncated",
  zotero_items: "progress.zoteroItems",
  zotero_changes: "progress.zoteroChanges",
  zotero_no_pdf: "progress.zoteroNoPdf",
  zotero_exported: "progress.zoteroExported",
  zotero_matched: "progress.zoteroMatched",
  zotero_export_failed: "progress.zoteroExportFailed",
};

/** A paper's line in a task's log (an upload, a Zotero import): its latest progress event. */
export interface PaperProgressLine {
  key: string;
  /** Null for a paper without a title: it still has its line. */
  title: string | null;
  event: Record<string, unknown>;
}

/**
 * The log with a paper-level event in its paper's one line (queued, OCR, ingested… replace each other),
 * so it names every paper once however many there are; ingestion keys them by the work id it started
 * with. Null for an event that is not about one paper.
 */
export function withPaperLine(
  lines: readonly PaperProgressLine[],
  data: Record<string, unknown>,
): PaperProgressLine[] | null {
  const key = data.level === "paper" && typeof data.workId === "string" ? data.workId : null;
  if (key == null) return null;
  const title = typeof data.paperTitle === "string" && data.paperTitle.length > 0 ? data.paperTitle : null;
  return [...lines.filter((line) => line.key !== key), { key, title, event: data }];
}

/** Lines whose wording has a place for the error; any other line with one gets it after its words. */
const KEYS_WITH_ERROR = new Set(
  Object.entries(progressStrings.en)
    .filter(([, text]) => text.includes("{{error}}"))
    .map(([name]) => `progress.${name}`),
);

/**
 * The event's own words: from its code when the client knows it, else the server's message. An error
 * the event carries is always shown: a fallback that hides why it was taken sends the user to the log.
 */
export function progressMessage(data: Record<string, unknown>): UiMessage {
  const code = progressCodeSchema.safeParse(data.code);
  const error = typeof data.error === "string" ? data.error : "";
  if (code.success) {
    const metrics = Object.fromEntries(
      Object.entries(asRecord(data.metrics)).filter(
        (entry): entry is [string, string | number] => typeof entry[1] === "string" || typeof entry[1] === "number",
      ),
    );
    // Passages the model left without a note come with no error to show.
    const key =
      code.data === "evidence_rationale_failed" && error === ""
        ? "progress.evidenceRationalePartial"
        : PROGRESS_KEYS[code.data];
    const message: UiMessage = { key, values: { ...metrics, error } };
    return error === "" || KEYS_WITH_ERROR.has(key)
      ? message
      : { key: "progress.withReason", values: { message, error } };
  }
  const message = typeof data.message === "string" ? data.message : "";
  if (error === "" || message.includes(error)) return message;
  return message === "" ? error : { key: "progress.withReason", values: { message, error } };
}

/**
 * The line a status event adds to the run log. Its step already says what happened at the start and
 * on a reconnect, so those are worded here; any other step brings its own detail (a cancel reason,
 * empty when there is none). Null when the event says nothing.
 */
export function statusDetailMessage(data: Record<string, unknown>): UiMessage | null {
  if (data.step === "init") return { key: "progress.started" };
  if (data.step === "reconnected") return { key: "progress.reconnected" };
  if (data.step === "cancelled" && data.cancelledByUser === true) return { key: "search.cancelledByUser" };
  if (data.step === "cancelled" && typeof data.reason === "string" && data.reason.length > 0) {
    return { key: "search.interrupted" };
  }
  return typeof data.detail === "string" ? data.detail : null;
}

/**
 * Human-readable line for a progress event. Provider/tool/paper events carry the same generic
 * message ("+38 papers") across many sources, so prefix with the source label that distinguishes
 * them — otherwise the live log shows a column of identical, contextless lines.
 */
export function progressDetailMessage(data: Record<string, unknown>): UiMessage {
  const message = progressMessage(data);
  const label =
    typeof data.provider === "string" && data.provider.length > 0
      ? data.provider
      : typeof data.toolName === "string" && data.toolName.length > 0
        ? data.toolName
        : typeof data.paperTitle === "string" && data.paperTitle.length > 0
          ? data.paperTitle
          : "";
  return label.length > 0 && (typeof message !== "string" || message.length > 0)
    ? { key: "progress.withSource", values: { source: label, message } }
    : message;
}
