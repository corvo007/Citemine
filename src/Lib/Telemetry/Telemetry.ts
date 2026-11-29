import { randomUUID } from "node:crypto";
import os from "node:os";
import { log } from "@/Lib/Logger";
import { classifyError, shortErrorDetail } from "@/Lib/Errors/ErrorClassifier";
import { isApiError } from "@/Lib/Errors/ApiError";
import { CITEMINE_VERSION, citemineBuildId, citemineCommitHash, citemineRuntimeMode } from "@/Lib/Server/Version";
import { isTelemetryConfigured, isTelemetryDebug, telemetryDisabledByEnv, telemetryKeys } from "@/Lib/Telemetry/Config";
import { MixpanelSink } from "@/Lib/Telemetry/Mixpanel";
import {
  closeSentry,
  flushSentry,
  initSentry,
  isSentryActive,
  sentryBreadcrumb,
  sentryCapture,
  type CaptureContext,
} from "@/Lib/Telemetry/Sentry";
import { acknowledgeTelemetryNotice, readTelemetryState, updateTelemetryState } from "@/Lib/Telemetry/State";
import type { ClientKind, EventProperties, TelemetryStatus } from "@/Types/Telemetry";

/**
 * The daemon's telemetry: one switch for usage events (Mixpanel), crash reports (Sentry) and run files
 * (RunUpload.ts). Nothing is sent before the notice was shown, while an environment variable or the user
 * turned it off, or from a build without keys. Every call here is synchronous for its caller and never
 * throws: a failure in telemetry must not reach the code it observes.
 */

const SHUTDOWN_FLUSH_MS = 3_000;

export type ProviderStage =
  | "search"
  | "pdf_source"
  | "download"
  | "full_text"
  | "database"
  | "llm"
  | "embedding"
  | "reranker"
  | "ocr";

interface ProviderTally {
  stage: ProviderStage;
  provider: string;
  ok: number;
  failed: number;
  kinds: Map<string, number>;
  lastErrors: string[];
  totalMs: number;
  maxMs: number;
}

interface RequestTally {
  client: ClientKind;
  route: string;
  count: number;
  errors: number;
  clientErrors: number;
  totalMs: number;
  maxMs: number;
}

let mixpanel: MixpanelSink | null = null;
let startedAt = Date.now();
let sessionId = randomUUID();
let installId: string | null = null;
const providerTallies = new Map<string, ProviderTally>();
const requestTallies = new Map<string, RequestTally>();

export function releaseName(): string {
  return `citemine@${CITEMINE_VERSION}`;
}

function environmentName(): string {
  const mode = citemineRuntimeMode();
  return mode === "dev" || mode === "bundle" ? "development" : "production";
}

/** Started (and not turned off since): events, reports and run files are sent, through whichever channel this build has. */
let started = false;

/** Whether events, reports and run files are sent now. */
export function isTelemetryActive(): boolean {
  return started;
}

/** This installation's ID while telemetry is active (run files are keyed by it). */
export function activeInstallId(): string | null {
  return isTelemetryActive() ? installId : null;
}

export function activeSessionId(): string {
  return sessionId;
}

export function telemetryStatus(): TelemetryStatus {
  const state = readTelemetryState();
  const disabledByEnv = telemetryDisabledByEnv();
  const configured = isTelemetryConfigured();
  const active = configured && disabledByEnv == null && state.enabled && state.noticeShownAt != null;
  const dsn = telemetryKeys().sentryDsn;
  return {
    enabled: state.enabled,
    disabledByEnv,
    noticeShown: state.noticeShownAt != null,
    configured,
    active,
    sentry:
      active && dsn.length > 0 && state.installId != null
        ? { dsn, release: releaseName(), environment: environmentName(), installId: state.installId }
        : null,
  };
}

/** Started-telemetry listeners: crash reporting in the native addon starts and stops with the rest. */
const lifecycle: Array<(on: boolean) => void> = [];

export function onTelemetryChange(listener: (on: boolean) => void): void {
  lifecycle.push(listener);
  if (isTelemetryActive()) listener(true);
}

function notify(on: boolean): void {
  for (const listener of lifecycle) {
    try {
      listener(on);
    } catch (err) {
      log.warn({ module: "Telemetry", err }, "Telemetry listener failed");
    }
  }
}

/** Start sending, when the state allows it; a second call while running does nothing. */
export async function startTelemetry(): Promise<void> {
  if (isTelemetryActive() || !telemetryStatus().active) return;
  const state = readTelemetryState();
  if (state.installId == null) return;
  installId = state.installId;
  sessionId = randomUUID();
  const keys = telemetryKeys();
  const debug = isTelemetryDebug();
  const build = await citemineBuildId();
  const common = {
    app_version: CITEMINE_VERSION,
    build,
    commit: citemineCommitHash(),
    runtime_mode: citemineRuntimeMode(),
    os: process.platform,
    os_release: os.release(),
    arch: process.arch,
    node_version: process.version,
    cpu_count: os.cpus().length,
    memory_gb: Math.round(os.totalmem() / 1024 ** 3),
    session_id: sessionId,
  };
  startedAt = Date.now();
  if (keys.mixpanelToken.length > 0 || debug) {
    mixpanel = new MixpanelSink({
      token: keys.mixpanelToken,
      distinctId: state.installId,
      common,
      debug,
      beforeFlush: drainTallies,
    });
  }
  if (keys.sentryDsn.length > 0 || debug) {
    initSentry({
      dsn: keys.sentryDsn,
      release: releaseName(),
      environment: environmentName(),
      debug,
      user: { id: state.installId },
      tags: {
        runtime_mode: common.runtime_mode,
        os: common.os,
        arch: common.arch,
        build: build ?? "dev",
        commit: common.commit ?? "unknown",
        session_id: sessionId,
      },
    });
  }
  started = true;
  notify(true);
  log.info(
    { module: "Telemetry", debug },
    debug
      ? "Telemetry debug: events and crash reports are printed to stderr, not sent"
      : "Diagnostic data and error reports on",
  );
}

/** The user (About page, CLI) turned telemetry on or off; off stops at once and drops what is queued. */
export async function setTelemetryEnabled(enabled: boolean): Promise<TelemetryStatus> {
  updateTelemetryState({ enabled });
  if (enabled) {
    await startTelemetry();
  } else {
    mixpanel?.discard();
    mixpanel = null;
    providerTallies.clear();
    requestTallies.clear();
    await closeSentry(1_000);
    started = false;
    notify(false);
  }
  return telemetryStatus();
}

/** A client showed the notice (page banner, CLI or MCP stderr); sending may start. */
export async function acknowledgeNotice(): Promise<TelemetryStatus> {
  acknowledgeTelemetryNotice();
  await startTelemetry();
  return telemetryStatus();
}

/**
 * Queue a usage event. Properties are flat (Mixpanel stores no nested objects): strings, numbers,
 * booleans, null, and lists of those; strings over 255 bytes are cut. Each event is also a breadcrumb.
 */
export function track(event: string, properties: EventProperties = {}): void {
  if (!isTelemetryActive()) return;
  mixpanel?.enqueue(event, properties);
  sentryBreadcrumb({ type: "info", category: "event", message: event, data: properties, timestamp: Date.now() / 1000 });
}

/** One provider try, counted and sent in the next batch as `provider_attempts`. */
export function recordProviderAttempt(
  stage: ProviderStage,
  provider: string,
  outcome: { ok: boolean; durationMs: number; error?: unknown },
): void {
  if (mixpanel == null) return;
  const key = `${stage}\u0000${provider}`;
  const tally = providerTallies.get(key) ?? {
    stage,
    provider,
    ok: 0,
    failed: 0,
    kinds: new Map<string, number>(),
    lastErrors: [],
    totalMs: 0,
    maxMs: 0,
  };
  const ms = Math.max(0, Math.round(outcome.durationMs));
  if (outcome.ok) tally.ok++;
  else {
    tally.failed++;
    const kind = errorKind(outcome.error) ?? "unknown";
    tally.kinds.set(kind, (tally.kinds.get(kind) ?? 0) + 1);
    // The last few messages, so a new failure mode is readable without opening a crash report.
    if (outcome.error != null) tally.lastErrors = [...tally.lastErrors, shortErrorDetail(outcome.error, 240)].slice(-5);
  }
  tally.totalMs += ms;
  tally.maxMs = Math.max(tally.maxMs, ms);
  providerTallies.set(key, tally);
}

/** One API request, counted per client and route pattern and sent as `api_requests`. */
export function recordApiRequest(client: ClientKind, route: string, status: number, durationMs: number): void {
  if (mixpanel == null) return;
  const key = `${client}\u0000${route}`;
  const tally = requestTallies.get(key) ?? {
    client,
    route,
    count: 0,
    errors: 0,
    clientErrors: 0,
    totalMs: 0,
    maxMs: 0,
  };
  tally.count++;
  if (status >= 500) tally.errors++;
  else if (status >= 400) tally.clientErrors++;
  tally.totalMs += durationMs;
  tally.maxMs = Math.max(tally.maxMs, durationMs);
  requestTallies.set(key, tally);
}

function drainTallies(): void {
  for (const tally of providerTallies.values()) {
    const attempts = tally.ok + tally.failed;
    track("provider_attempts", {
      stage: tally.stage,
      provider: tally.provider,
      attempts,
      ok: tally.ok,
      failed: tally.failed,
      success_rate: attempts > 0 ? tally.ok / attempts : null,
      failure_kinds: [...tally.kinds.entries()].map(([kind, n]) => `${kind}:${n}`),
      last_errors: tally.lastErrors,
      total_ms: tally.totalMs,
      avg_ms: attempts > 0 ? Math.round(tally.totalMs / attempts) : null,
      max_ms: tally.maxMs,
    });
  }
  providerTallies.clear();
  for (const tally of requestTallies.values()) {
    track("api_requests", {
      client: tally.client,
      route: tally.route,
      count: tally.count,
      errors: tally.errors,
      client_errors: tally.clientErrors,
      avg_ms: Math.round(tally.totalMs / tally.count),
      max_ms: tally.maxMs,
    });
  }
  requestTallies.clear();
}

/** A stable kind for a failure: the ApiError code, or the classifier's category. */
export function errorKind(error: unknown): string | null {
  if (error == null) return null;
  if (isApiError(error)) return error.code;
  return classifyError(error);
}

/**
 * Errors that are the user's input or configuration, not a defect: shown to the user and counted in usage
 * events, not sent as crash reports. Upstream failures (PROVIDER_ERROR, TIMEOUT, rate limits) are
 * reported: a provider that changed its API or a model that stopped answering is exactly what to see.
 */
const EXPECTED_CODES = new Set(["BAD_REQUEST", "AUTH_ERROR", "NOT_FOUND", "CONFLICT", "VALIDATION_ERROR"]);

export function isReportableError(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return false;
  if (isApiError(error)) return !EXPECTED_CODES.has(error.code);
  return true;
}

/** Report a defect or an upstream failure; the user's own input and configuration errors are skipped. */
export function captureError(error: unknown, context: CaptureContext & { area: string }): string | undefined {
  if (!isSentryActive() || !isReportableError(error)) return undefined;
  const { area, ...rest } = context;
  return sentryCapture(error, { ...rest, tags: { area, ...rest.tags } });
}

/** Report something that is not a thrown error (a native crash the supervisor recorded). */
export function captureReport(error: Error, context: CaptureContext & { area: string }): string | undefined {
  if (!isSentryActive()) return undefined;
  const { area, ...rest } = context;
  return sentryCapture(error, { ...rest, tags: { area, ...rest.tags } });
}

/** Before an exit after a fatal error: send what is pending, briefly. */
export async function flushTelemetry(timeoutMs = 2_000): Promise<void> {
  await Promise.allSettled([mixpanel?.close(timeoutMs), flushSentry(timeoutMs)]);
}

/** Graceful shutdown: report the session, then send everything left, at most a few seconds. */
export async function shutdownTelemetry(): Promise<void> {
  if (mixpanel != null) {
    track("daemon_stopped", {
      uptime_s: Math.round((Date.now() - startedAt) / 1000),
      delivery_failures: mixpanel.deliveryFailures,
    });
  }
  await Promise.allSettled([mixpanel?.close(SHUTDOWN_FLUSH_MS), closeSentry(SHUTDOWN_FLUSH_MS)]);
  mixpanel = null;
  started = false;
  notify(false);
}
