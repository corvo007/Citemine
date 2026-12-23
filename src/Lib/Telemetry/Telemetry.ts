import { randomUUID } from "node:crypto";
import os from "node:os";
import { currentLogBindings, log } from "@/Lib/Logger";
import { classifyError } from "@/Lib/Errors/ErrorClassifier";
import { isApiError } from "@/Lib/Errors/ApiError";
import { CITEMINE_VERSION, citemineBuildId, citemineCommitHash, citemineRuntimeMode } from "@/Lib/Server/Version";
import {
  isSentryConfigured,
  isSentryDisabledByEnv,
  isTelemetryConfigured,
  isTelemetryDebug,
  telemetryDisabledByEnv,
  telemetryKeys,
} from "@/Lib/Telemetry/Config";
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
import { ensureInstallId, readTelemetryState, updateTelemetryState } from "@/Lib/Telemetry/State";
import type { ClientKind, EventProperties, TelemetryStatus } from "@/Types/Telemetry";

export { isSentryActive };

/**
 * The daemon's telemetry and crash reporting:
 * - Usage telemetry (Mixpanel events, run files in RunUpload.ts, pipeline trace spans): controlled by
 *   the user's switch and `CITEMINE_TELEMETRY_DISABLED` / `CI`.
 * - Error & crash reporting (Sentry): stays active in builds with a Sentry DSN even when usage
 *   telemetry is off, and is disabled only in `CI` or unconfigured builds.
 *
 * Every call here is synchronous for its caller and never throws: a failure in telemetry must not
 * reach the code it observes.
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
const sessionId = randomUUID();
const providerTallies = new Map<string, ProviderTally>();
const requestTallies = new Map<string, RequestTally>();

export function releaseName(): string {
  return `citemine@${CITEMINE_VERSION}`;
}

function environmentName(): string {
  const mode = citemineRuntimeMode();
  return mode === "dev" || mode === "bundle" ? "development" : "production";
}

function mixpanelOsName(platform: NodeJS.Platform): string {
  if (platform === "darwin") return "Mac OS X";
  if (platform === "win32") return "Windows";
  if (platform === "linux") return "Linux";
  return platform;
}

/** Whether usage telemetry (Mixpanel events, run files, pipeline span tracing) is active now. */
let telemetryStarted = false;

/** Whether usage telemetry (events and run files) is sent now. */
export function isTelemetryActive(): boolean {
  return telemetryStarted;
}

export function activeSessionId(): string {
  return sessionId;
}

export function telemetryStatus(): TelemetryStatus {
  const state = readTelemetryState();
  const disabledByEnv = telemetryDisabledByEnv();
  const configured = isTelemetryConfigured();
  const active = configured && disabledByEnv == null && state.enabled;
  const dsn = telemetryKeys().sentryDsn;
  const sentryActive = !isSentryDisabledByEnv() && dsn.length > 0;
  return {
    enabled: state.enabled,
    disabledByEnv,
    configured,
    active,
    sentry: sentryActive
      ? { dsn, release: releaseName(), environment: environmentName(), installId: ensureInstallId(), sessionId }
      : null,
  };
}

let startInFlight: Promise<void> | null = null;

/** Start Sentry and/or usage telemetry when allowed; concurrent or repeated calls for an already-started channel do nothing. */
export async function startTelemetry(): Promise<void> {
  if (startInFlight != null) {
    await startInFlight;
    return;
  }
  const run = doStartTelemetry().finally(() => {
    if (startInFlight === run) startInFlight = null;
  });
  startInFlight = run;
  await run;
}

async function doStartTelemetry(): Promise<void> {
  const wantUsage = !telemetryStarted && telemetryStatus().active;
  const wantSentry = !isSentryActive() && !isSentryDisabledByEnv() && isSentryConfigured();
  if (!wantUsage && !wantSentry) return;

  const id = ensureInstallId();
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
    $os: mixpanelOsName(process.platform),
    $os_version: os.release(),
    arch: process.arch,
    node_version: process.version,
    cpu_count: os.cpus().length,
    memory_gb: Math.round(os.totalmem() / 1024 ** 3),
    session_id: sessionId,
  };

  if (wantSentry) {
    initSentry({
      dsn: keys.sentryDsn,
      release: releaseName(),
      environment: environmentName(),
      debug,
      user: { id },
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

  if (wantUsage) {
    startedAt = Date.now();
    if (keys.mixpanelToken.length > 0 || debug) {
      mixpanel = new MixpanelSink({
        token: keys.mixpanelToken,
        distinctId: id,
        common,
        debug,
        aggregates: takeTallies,
      });
    }
    telemetryStarted = true;
  }

  if (debug) {
    log.info(
      { module: "Telemetry", debug },
      "Telemetry debug: events and crash reports are printed to stderr, not sent",
    );
  } else {
    const activeChannels = [wantUsage ? "diagnostic data" : null, wantSentry ? "error reports" : null].filter(
      (part): part is string => part != null,
    );
    log.info({ module: "Telemetry", debug }, `${activeChannels.join(" and ")} on`);
  }
}

/**
 * The user (About page, CLI) turned usage telemetry on or off. Off stops collecting usage events and
 * run files while flushing already-queued Mixpanel events; Sentry error and crash reporting stays active.
 */
export async function setTelemetryEnabled(enabled: boolean): Promise<TelemetryStatus> {
  updateTelemetryState({ enabled });
  if (enabled) {
    await startTelemetry();
  } else {
    telemetryStarted = false;
    const sink = mixpanel;
    mixpanel = null;
    await sink?.close(SHUTDOWN_FLUSH_MS);
  }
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
    totalMs: 0,
    maxMs: 0,
  };
  const ms = Math.max(0, Math.round(outcome.durationMs));
  if (outcome.ok) tally.ok++;
  else {
    tally.failed++;
    const kind = errorKind(outcome.error) ?? "unknown";
    tally.kinds.set(kind, (tally.kinds.get(kind) ?? 0) + 1);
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

/** The provider and request counters as `provider_attempts` and `api_requests` events; the counters restart. */
function takeTallies(): Array<{ event: string; properties: EventProperties }> {
  const events: Array<{ event: string; properties: EventProperties }> = [];
  for (const tally of providerTallies.values()) {
    const attempts = tally.ok + tally.failed;
    events.push({
      event: "provider_attempts",
      properties: {
        stage: tally.stage,
        provider: tally.provider,
        attempts,
        ok: tally.ok,
        failed: tally.failed,
        success_rate: attempts > 0 ? tally.ok / attempts : null,
        failure_kinds: [...tally.kinds.entries()].map(([kind, n]) => `${kind}:${n}`),
        total_ms: tally.totalMs,
        avg_ms: attempts > 0 ? Math.round(tally.totalMs / attempts) : null,
        max_ms: tally.maxMs,
      },
    });
  }
  providerTallies.clear();
  for (const tally of requestTallies.values()) {
    events.push({
      event: "api_requests",
      properties: {
        client: tally.client,
        route: tally.route,
        count: tally.count,
        errors: tally.errors,
        client_errors: tally.clientErrors,
        avg_ms: Math.round(tally.totalMs / tally.count),
        max_ms: tally.maxMs,
      },
    });
  }
  requestTallies.clear();
  return events;
}

/** A stable kind for a failure: the ApiError code, or the classifier's category. */
export function errorKind(error: unknown): string | null {
  if (error == null) return null;
  if (isApiError(error)) return error.code;
  return classifyError(error);
}

/**
 * Errors that belong to user input, companion offline state, or transient upstream/network conditions
 * rather than a code defect: shown to the user and tallied in Mixpanel, skipped for Sentry.
 * Non-retryable `PROVIDER_ERROR` (broken response schemas/contracts), `INTERNAL_ERROR`, uncaught
 * errors, native crashes, and severe query degradation warnings still go to Sentry.
 */
const EXPECTED_CODES = new Set([
  "BAD_REQUEST",
  "AUTH_ERROR",
  "NOT_FOUND",
  "CONFLICT",
  "VALIDATION_ERROR",
  "CONNECTOR_OFFLINE",
  "RATE_LIMITED",
  "SERVICE_UNAVAILABLE",
  "TIMEOUT",
]);

export function isReportableError(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return false;
  if (isApiError(error)) {
    if (EXPECTED_CODES.has(error.code)) return false;
    if (error.code === "PROVIDER_ERROR" && error.retryable) return false;
  }
  return true;
}

function scopeTags(): Record<string, string> {
  const scope = currentLogBindings();
  const tags: Record<string, string> = {};
  if (typeof scope["queryId"] === "string" && scope["queryId"].length > 0) tags["query_id"] = scope["queryId"];
  if (typeof scope["taskId"] === "string" && scope["taskId"].length > 0) tags["task_id"] = scope["taskId"];
  if (typeof scope["requestId"] === "string" && scope["requestId"].length > 0) tags["request_id"] = scope["requestId"];
  return tags;
}

/** Report a defect or an upstream failure; the user's own input and configuration errors are skipped. */
export function captureError(error: unknown, context: CaptureContext & { area: string }): string | undefined {
  if (!isSentryActive() || !isReportableError(error)) return undefined;
  const { area, ...rest } = context;
  return sentryCapture(error, { ...rest, tags: { ...scopeTags(), area, ...rest.tags } });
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
  telemetryStarted = false;
}
