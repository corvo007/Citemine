import os from "node:os";
import { log } from "@/Lib/Logger";
import { isCustomDataDir } from "@/Lib/Paths";
import { formatExitCode } from "@/Lib/Server/ExitCode";
import { readDaemonExit } from "@/Lib/Server/DaemonExit";
import { isRemoteAccessConfigured } from "@/Lib/Server/LocalServerSecurity";
import { classifyHostKind, pathCoarseFeatures } from "@/Lib/Telemetry/Sanitize";
import { readTelemetryState, updateTelemetryState } from "@/Lib/Telemetry/State";
import { captureReport, isSentryActive, isTelemetryActive, track } from "@/Lib/Telemetry/Telemetry";
import { listLibraries } from "@/Services/Library/Libraries";
import { getWorkCountForLibraries } from "@/Services/Library/CorpusStats";
import { getSettings } from "@/Services/Settings";
import { DATA_DIR } from "@/DB/Client";

/**
 * What the daemon reports about itself when it starts: coarse non-identifying setup counts, host
 * kinds, and path characteristics (no library names, raw data directory paths, private URLs, or keys),
 * plus any previous supervisor-recorded native crash for Sentry.
 */

/** `app_started`: non-identifying setup snapshot, flat for Mixpanel. */
export function reportStartup(): void {
  if (!isTelemetryActive()) return;
  const s = getSettings();
  const enabled = <T extends { enabled?: boolean }>(entries: T[]) => entries.filter((entry) => entry.enabled !== false);
  const libraries = listLibraries();
  const dataDirFeatures = pathCoarseFeatures(DATA_DIR);
  const enabledLlmProviders = enabled(s.llmProviders);
  const roles = s.llm;
  track("app_started", {
    custom_data_dir: isCustomDataDir(DATA_DIR),
    data_dir_cloud_sync: dataDirFeatures.cloudSync,
    data_dir_has_non_ascii: dataDirFeatures.hasNonAscii,
    data_dir_over_260: dataDirFeatures.over260,
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    cpu_model: os.cpus()[0]?.model ?? null,
    library_count: libraries.filter((library) => library.origin === "user").length,
    dr_library_count: libraries.filter((library) => library.origin === "deep_research").length,
    paper_count: getWorkCountForLibraries("all"),
    onboarding_completed: enabledLlmProviders.some((p) => p.models.length > 0),
    llm_host_kinds: [...new Set(enabledLlmProviders.map((p) => classifyHostKind(p.apiHost)))].sort(),
    llm_provider_types: [...new Set(enabledLlmProviders.map((p) => p.type))].sort(),
    model_planner: roles.planner.model,
    model_answer: roles.answer.model,
    model_judge: roles.judge?.model ?? null,
    model_summarizer: roles.summarizer?.model ?? null,
    model_dr_coordinator: roles.deepResearch.coordinator.model,
    model_dr_researcher: roles.deepResearch.researcher.model,
    model_dr_evaluator: roles.deepResearch.evaluator.model,
    model_dr_writer: roles.deepResearch.writer.model,
    embedding_provider: s.embedding.provider,
    embedding_model: s.embedding.model,
    embedding_host_kind: classifyHostKind(s.embedding.baseUrl),
    reranker_provider: s.reranker.provider,
    reranker_model: s.reranker.model,
    reranker_host_kind: classifyHostKind(s.reranker.baseUrl),
    ocr_providers: enabled(s.ocr.providers).map((p) => p.provider),
    ocr_mode: s.ocr.ocrMode,
    search_providers: enabled(s.onlineSearch.searchProviders).map((p) => p.provider),
    pdf_source_providers: enabled(s.onlineSearch.pdfSourceProviders).map((p) => p.provider),
    download_providers: enabled(s.onlineSearch.downloadProviders).map((p) => p.provider),
    full_text_providers: enabled(s.onlineSearch.fullTextProviders).map((p) => p.provider),
    acquisition_mode: s.onlineSearch.acquisitionMode ?? null,
    has_proxy: s.network.proxy.enabled,
    contact_email_set: s.contactEmail.length > 0,
    zotero_configured: s.zotero.baseUrl.length > 0,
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
  if (!isSentryActive()) return;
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
    attachments: [{ filename: "daemon-stderr.log", data: exit.stderrTail, contentType: "text/plain" }],
  });
  updateTelemetryState({ reportedExitAt: exit.exitedAt });
  log.info({ module: "Telemetry" }, `Reported the previous daemon crash (${how})`);
}
