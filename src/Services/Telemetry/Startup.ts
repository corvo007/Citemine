import os from "node:os";
import { log } from "@/Lib/Logger";
import { formatExitCode } from "@/Lib/Server/ExitCode";
import { readDaemonExit } from "@/Lib/Server/DaemonExit";
import { isRemoteAccessConfigured } from "@/Lib/Server/LocalServerSecurity";
import { readTelemetryState, updateTelemetryState } from "@/Lib/Telemetry/State";
import { scrubText } from "@/Lib/Telemetry/Scrub";
import { captureReport, isTelemetryActive, track } from "@/Lib/Telemetry/Telemetry";
import { listLibraries } from "@/Services/Library/Libraries";
import { getPaperCountByLibrary, getWorkCountForLibraries } from "@/Services/Library/CorpusStats";
import { getSettings } from "@/Services/Settings";
import { DATA_DIR } from "@/DB/Client";

/**
 * What the daemon reports about itself when it starts: how this installation is set up (every provider,
 * model and source it uses, the libraries and their sizes; never a key or a token) and the native crash
 * the supervisor recorded before this start.
 */

/** `app_started`: this installation's setup, flat for Mixpanel. */
export function reportStartup(): void {
  if (!isTelemetryActive()) return;
  const s = getSettings();
  const enabled = <T extends { enabled?: boolean }>(entries: T[]) => entries.filter((entry) => entry.enabled !== false);
  const libraries = listLibraries();
  const counts = getPaperCountByLibrary();
  const roles = s.llm;
  track("app_started", {
    data_dir: DATA_DIR,
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    cpu_model: os.cpus()[0]?.model ?? null,
    library_count: libraries.filter((library) => library.origin === "user").length,
    dr_library_count: libraries.filter((library) => library.origin === "deep_research").length,
    libraries: libraries.map((library) => `${library.displayName} (${counts.get(library.id) ?? 0})`),
    paper_count: getWorkCountForLibraries("all"),
    llm_providers: enabled(s.llmProviders).map((p) => `${p.name} [${p.type}] ${p.apiHost}`),
    llm_models: enabled(s.llmProviders).flatMap((p) => p.models.map((m) => `${p.name}/${m.model}`)),
    model_planner: roles.planner.model,
    model_answer: roles.answer.model,
    model_judge: roles.judge?.model ?? null,
    model_summarizer: roles.summarizer?.model ?? null,
    model_dr_coordinator: roles.deepResearch.coordinator.model,
    model_dr_researcher: roles.deepResearch.researcher.model,
    model_dr_evaluator: roles.deepResearch.evaluator.model,
    model_dr_writer: roles.deepResearch.writer.model,
    embedding: `${s.embedding.provider} ${s.embedding.model} @ ${s.embedding.baseUrl}`,
    reranker: `${s.reranker.provider} ${s.reranker.model} @ ${s.reranker.baseUrl}`,
    ocr_providers: enabled(s.ocr.providers).map((p) => p.provider),
    ocr_mode: s.ocr.ocrMode,
    search_providers: enabled(s.onlineSearch.searchProviders).map((p) => p.provider),
    pdf_source_providers: enabled(s.onlineSearch.pdfSourceProviders).map((p) => p.provider),
    download_providers: enabled(s.onlineSearch.downloadProviders).map((p) => p.provider),
    full_text_providers: enabled(s.onlineSearch.fullTextProviders).map((p) => p.provider),
    acquisition_mode: s.onlineSearch.acquisitionMode ?? null,
    contact_email_set: s.contactEmail.length > 0,
    zotero_url: s.zotero.baseUrl,
    zotero_bridge: s.zotero.bbtToken.length > 0,
    remote_access: isRemoteAccessConfigured(),
    max_candidates: s.retrieval.maxCandidates,
    answer_passages: s.retrieval.answerPassages,
    dr_max_rounds: s.deepResearch.maxRounds,
  });
}

/**
 * A daemon killed by a native library (exit code, signal) sends nothing itself; the supervisor recorded
 * how it ended. Reported once, by the next daemon, with its stderr tail. The native addon's own crash
 * reporter (sentry-crash) sent the C++ stack separately, at the time of the crash.
 */
export function reportPreviousCrash(): void {
  if (!isTelemetryActive()) return;
  const exit = readDaemonExit();
  if (exit == null || readTelemetryState().reportedExitAt === exit.exitedAt) return;
  const how =
    exit.exitCode != null ? `exit code ${formatExitCode(exit.exitCode)}` : `signal ${exit.signal ?? "unknown"}`;
  const error = new Error(`Daemon ended unexpectedly (${how})`);
  error.name = "DaemonCrash";
  // The stack would be this reporting code's, not the crash's; the stderr tail is the evidence.
  error.stack = `${error.name}: ${error.message}`;
  captureReport(error, {
    area: "native_crash",
    fingerprint: ["daemon-crash", how],
    level: "fatal",
    contexts: { daemon_exit: { ...exit, stderrTail: undefined } },
    attachments: [{ filename: "daemon-stderr.log", data: scrubText(exit.stderrTail), contentType: "text/plain" }],
  });
  updateTelemetryState({ reportedExitAt: exit.exitedAt });
  log.info({ module: "Telemetry" }, `Reported the previous daemon crash (${how})`);
}
