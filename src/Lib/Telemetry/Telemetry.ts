import { randomUUID } from "node:crypto";
import os from "node:os";
import { log } from "@/Lib/Logger";
import { classifyError } from "@/Lib/Errors/ErrorClassifier";
import { isApiError } from "@/Lib/Errors/ApiError";
import { CITEMINE_VERSION, citemineBuildId, citemineCommitHash, citemineRuntimeMode } from "@/Lib/Server/Version";
import { isTelemetryConfigured, isTelemetryDebug, telemetryDisabledByEnv, telemetryKeys } from "@/Lib/Telemetry/Config";
import { MixpanelSink } from "@/Lib/Telemetry/Mixpanel";
import { closeSentry, flushSentry, initSentry, isSentryActive, sentryCapture } from "@/Lib/Telemetry/Sentry";
import { acknowledgeTelemetryNotice, readTelemetryState, updateTelemetryState } from "@/Lib/Telemetry/State";
import type { ClientKind, ServerEvent, TelemetryEventProperties, TelemetryStatus } from "@/Types/Telemetry";

/**
 * The daemon's telemetry: one switch for usage events (Mixpanel) and crash reports (Sentry). Nothing is
 * sent before the notice was shown, while an environment variable or the user turned it off, or from a
 * build without keys. Every call here is synchronous for its caller and never throws: a failure in
 * telemetry must not reach the code it observes.
 */

const SHUTDOWN_FLUSH_MS = 3_000;

type ProviderStage = TelemetryEventProperties<"provider_attempts">["stage"];

interface ProviderTally {
  stage: ProviderStage;
  provider: string;
  ok: number;
  failed: number;
  kinds: Set<string>;
  totalMs: number;
}

interface RequestTally {
  client: ClientKind;
  route: string;
  count: number;
  errors: number;
}

let mixpanel: MixpanelSink | null = null;
let startedAt = Date.now();
const providerTallies = new Map<string, ProviderTally>();
const requestTallies = new Map<string, RequestTally>();

function releaseName(): string {
  return `citemine@${CITEMINE_VERSION}`;
}

function environmentName(): string {
  const mode = citemineRuntimeMode();
  return mode === "dev" || mode === "bundle" ? "development" : "production";
}

/** Whether events and reports are sent now. */
export function isTelemetryActive(): boolean {
  return mixpanel != null || isSentryActive();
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
    sentry: active && dsn.length > 0 ? { dsn, release: releaseName(), environment: environmentName() } : null,
  };
}

/** Start sending, when the state allows it; a second call while running does nothing. */
export async function startTelemetry(): Promise<void> {
  if (isTelemetryActive() || !telemetryStatus().active) return;
  const state = readTelemetryState();
  if (state.installId == null) return;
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
    session_id: randomUUID(),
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
      tags: { runtime_mode: common.runtime_mode, os: common.os, arch: common.arch, build: build ?? "dev" },
    });
  }
  log.info(
    { module: "Telemetry", debug },
    debug
      ? "Telemetry debug: events and crash reports are printed to stderr, not sent"
      : "Anonymous usage statistics and crash reports on",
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
  }
  return telemetryStatus();
}

/** A client showed the notice (page banner, CLI or MCP stderr); sending may start. */
export async function acknowledgeNotice(): Promise<TelemetryStatus> {
  acknowledgeTelemetryNotice();
  await startTelemetry();
  return telemetryStatus();
}

/** Queue a usage event; checked against serverEventSchema, so a property outside the schema never leaves. */
export function track(event: ServerEvent): void {
  mixpanel?.enqueue(event);
}

/** One provider try, counted and sent in the next batch as `provider_attempts`. */
export function recordProviderAttempt(
  stage: ProviderStage,
  provider: string,
  outcome: { ok: boolean; durationMs: number; error?: unknown },
): void {
  if (mixpanel == null) return;
  const key = `${stage}\u0000${provider}`;
  const tally = providerTallies.get(key) ?? { stage, provider, ok: 0, failed: 0, kinds: new Set<string>(), totalMs: 0 };
  if (outcome.ok) tally.ok++;
  else {
    tally.failed++;
    tally.kinds.add(errorKind(outcome.error) ?? "unknown");
  }
  tally.totalMs += Math.max(0, Math.round(outcome.durationMs));
  providerTallies.set(key, tally);
}

/** One API request, counted per client and route pattern and sent as `api_requests`. */
export function recordApiRequest(client: ClientKind, route: string, status: number): void {
  if (mixpanel == null) return;
  const key = `${client}\u0000${route}`;
  const tally = requestTallies.get(key) ?? { client, route, count: 0, errors: 0 };
  tally.count++;
  if (status >= 500) tally.errors++;
  requestTallies.set(key, tally);
}

function drainTallies(): void {
  for (const tally of providerTallies.values()) {
    track({
      event: "provider_attempts",
      properties: {
        stage: tally.stage,
        provider: tally.provider,
        ok: tally.ok,
        failed: tally.failed,
        failure_kinds: [...tally.kinds].sort(),
        total_ms: tally.totalMs,
      },
    });
  }
  providerTallies.clear();
  for (const tally of requestTallies.values()) {
    track({
      event: "api_requests",
      properties: { client: tally.client, route: tally.route, count: tally.count, errors: tally.errors },
    });
  }
  requestTallies.clear();
}

/** A stable kind for a failure: the ApiError code, or the classifier's category. Never the message. */
export function errorKind(error: unknown): string | null {
  if (error == null) return null;
  if (isApiError(error)) return error.code;
  return classifyError(error);
}

/**
 * Errors that are the user's input, their configuration or an upstream service, not a defect: shown to
 * the user and counted in usage events, not sent as crash reports.
 */
const EXPECTED_CODES = new Set([
  "BAD_REQUEST",
  "AUTH_ERROR",
  "NOT_FOUND",
  "CONFLICT",
  "VALIDATION_ERROR",
  "RATE_LIMITED",
  "PROVIDER_ERROR",
  "SERVICE_UNAVAILABLE",
  "TIMEOUT",
]);

export function isReportableError(error: unknown): boolean {
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) return false;
  if (isApiError(error)) return !EXPECTED_CODES.has(error.code);
  return true;
}

/** Report a defect; expected failures (see isReportableError) are skipped. */
export function captureError(error: unknown, context: { area: string; level?: "error" | "fatal" }): void {
  if (!isSentryActive() || !isReportableError(error)) return;
  sentryCapture(error, { tags: { area: context.area }, level: context.level });
}

/** Report something that is not a thrown error (a native crash the supervisor recorded). */
export function captureReport(
  error: Error,
  context: { area: string; fingerprint: string[]; level?: "error" | "fatal" },
): void {
  if (!isSentryActive()) return;
  sentryCapture(error, { tags: { area: context.area }, fingerprint: context.fingerprint, level: context.level });
}

/** Before an exit after a fatal error: send what is pending, briefly. */
export async function flushTelemetry(timeoutMs = 2_000): Promise<void> {
  await Promise.allSettled([mixpanel?.close(timeoutMs), flushSentry(timeoutMs)]);
}

/** Graceful shutdown: report the session, then send everything left, at most a few seconds. */
export async function shutdownTelemetry(): Promise<void> {
  if (mixpanel != null) {
    track({
      event: "daemon_stopped",
      properties: {
        uptime_s: Math.round((Date.now() - startedAt) / 1000),
        delivery_failures: mixpanel.deliveryFailures,
      },
    });
  }
  await Promise.allSettled([mixpanel?.close(SHUTDOWN_FLUSH_MS), closeSentry(SHUTDOWN_FLUSH_MS)]);
  mixpanel = null;
}
