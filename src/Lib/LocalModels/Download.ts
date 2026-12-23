/**
 * Downloading the local models into the data directory; no build ships them, in development or release. Onboarding,
 * a run that may parse PDFs or the first PDF starts it; the PDF extractor waits for its files; the settings page,
 * onboarding and upload panel read its state.
 *
 * A daemon-level background job like the model-capabilities refresh, not a TaskRegistry task: no request starts
 * it and nothing observes or cancels it directly. While a download is running, `isLocalModelDownloadRunning()`
 * holds off `/shutdown/idle` and `IdleClock` so transfers are not interrupted mid-flight; a forced shutdown still
 * stops it and the next launch resumes from the partial file. An extraction waiting for the models runs inside its
 * own task, which also keeps the daemon up.
 */
import { createHash } from "node:crypto";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { http } from "@/Lib/HttpClient";
import { log } from "@/Lib/Logger";
import { abortableSleep, withRetry } from "@/Lib/Concurrency/Retry";
import { classifyError } from "@/Lib/Errors/ErrorClassifier";
import { errorText } from "@/Lib/Errors/ErrorContext";
import { errorKind, track } from "@/Lib/Telemetry/Telemetry";
import {
  downloadOrder,
  filesOf,
  localModelManifest,
  localModelsLocation,
  modelEndpoints,
  modelFilePath,
  modelFileUrl,
  type LocalModelsLocation,
} from "@/Lib/LocalModels/Manifest";
import type { LocalModelFile, LocalModelGroup, LocalModelManifest, LocalModelsStatus } from "@/Types/LocalModels";

const MODULE = "LocalModels";
/** The SHA-256 each file had when its download was checked, by manifest path: a file counts only with its manifest hash. */
const CHECKED_FILE = ".checked.json";
/** Maximum wait for response headers before treating an endpoint as unreachable (e.g. blocked Hugging Face in China). */
const CONNECT_TIMEOUT_MS = 10_000;
/** A connection that delivers nothing for this long is dropped and retried, resuming from what arrived. */
const STALL_MS = 30_000;

class EndpointConnectTimeoutError extends Error {
  constructor(host: string) {
    super(`${host} did not respond within ${CONNECT_TIMEOUT_MS / 1000} s`);
    this.name = "EndpointConnectTimeoutError";
  }
}

function isUnreachableBeforeResponse(err: unknown): boolean {
  return err instanceof EndpointConnectTimeoutError || classifyError(err) === "network";
}
/** impit's timeout covers the whole response, body included: above the largest file (130 MB) at 50 KB/s. */
const REQUEST_TIMEOUT_MS = 2 * 60 * 60 * 1000;
/** Free space kept beyond the files themselves. */
const DISK_MARGIN_BYTES = 200 * 1024 * 1024;
/** Avoid re-hashing hundreds of MB if several jobs fail together on a corrupt model file. */
const MODEL_REPAIR_COOLDOWN_MS = 60_000;

const checkedSchema = z.record(z.string(), z.string());

let running: Promise<void> | null = null;
let currentAbort: AbortController | null = null;
let receivedBytes = 0;
let endpointInUse: string | null = null;
let lastFailure: string | null = null;
const lastRepairAt = new Map<LocalModelGroup, number>();
const listeners: Array<(group: LocalModelGroup) => void> = [];

/** Called when a group's last file arrives during this process (not for files already in place at launch). */
export function onModelsDownloaded(listener: (group: LocalModelGroup) => void): void {
  listeners.push(listener);
}

/**
 * At daemon start: continue a download an earlier process began (its directory exists). A first download is
 * started by onboarding, a run that may parse PDFs, or the first PDF, not by every daemon (CLI, MCP, tests).
 */
export function resumeLocalModelDownload(): void {
  const location = localModelsLocation();
  if (location.source === "downloaded" && existsSync(location.dir)) startLocalModelDownload();
}

/** Start the download when the models are kept in the data directory and some are missing; a no-op otherwise. */
export function startLocalModelDownload(): void {
  if (running != null) return;
  const location = localModelsLocation();
  if (location.source !== "downloaded") return;
  const manifest = localModelManifest();
  if (missingFiles(location, manifest).length === 0) return;
  lastFailure = null;
  const started = Date.now();
  const abort = new AbortController();
  currentAbort = abort;
  const run = download(location, manifest, modelEndpoints(manifest), abort.signal)
    .then(() => {
      log.info({ module: MODULE, dir: location.dir }, "Local models downloaded");
      track("local_models_download", { outcome: "ok", endpoint: endpointInUse, duration_ms: Date.now() - started });
    })
    .catch((err: unknown) => {
      if (abort.signal.aborted) {
        log.info({ module: MODULE }, "Local model download cancelled for restart");
        return;
      }
      lastFailure = errorText(err);
      log.error({ module: MODULE, err }, "Local model download stopped");
      track("local_models_download", {
        outcome: "error",
        endpoint: endpointInUse,
        duration_ms: Date.now() - started,
        received_mb: megabytes(receivedBytes),
        error_kind: errorKind(err),
      });
    })
    .finally(() => {
      if (running === run) {
        running = null;
        currentAbort = null;
        endpointInUse = null;
      }
    });
  running = run;
}

/**
 * Abort an in-flight download (or retry a failed one) so a newly saved proxy takes effect immediately
 * while preserving `.part` resume progress. No-op when models are ready or download never started.
 */
export function restartLocalModelDownload(): void {
  if (running != null) {
    const prev = running;
    const abort = currentAbort;
    running = null;
    currentAbort = null;
    endpointInUse = null;
    abort?.abort(new DOMException("Proxy configuration changed", "AbortError"));
    void prev.finally(() => {
      startLocalModelDownload();
    });
    return;
  }
  if (lastFailure != null) {
    startLocalModelDownload();
  }
}

/** Whether a local model download is currently running in this daemon process. */
export function isLocalModelDownloadRunning(): boolean {
  return running != null;
}

export function localModelsStatus(): LocalModelsStatus {
  const location = localModelsLocation();
  const manifest = localModelManifest();
  const checked = readChecked(location);
  const present = (file: LocalModelFile) => isInstalled(location, file, checked);
  const totalBytes = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
  const ready = manifest.files.every(present);
  return {
    source: location.source,
    dir: location.dir,
    state: ready ? "ready" : running != null ? "downloading" : lastFailure != null ? "failed" : "missing",
    extractionReady: filesOf(manifest, "extraction").every(present),
    discourseReady: filesOf(manifest, "discourse").every(present),
    totalBytes,
    receivedBytes:
      running != null
        ? Math.min(receivedBytes, totalBytes)
        : manifest.files.filter(present).reduce((sum, file) => sum + file.bytes, 0),
    endpoint: endpointInUse,
    error: running == null && !ready ? lastFailure : null,
  };
}

/** Whether every file of a group is in place: always for the directory CITEMINE_MODELS_DIR names. */
export function localModelsInstalled(group: LocalModelGroup): boolean {
  const location = localModelsLocation();
  if (location.source !== "downloaded") return true;
  const checked = readChecked(location);
  return filesOf(localModelManifest(), group).every((file) => isInstalled(location, file, checked));
}

async function fileSha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

/**
 * Verify every downloaded model file in `group` against its manifest size and SHA-256 after an
 * ONNX Runtime load error. Corrupted or missing files are deleted, unmarked in `.checked.json`, and
 * queued for background re-download; user-managed `CITEMINE_MODELS_DIR` directories are left untouched.
 */
export async function repairCorruptedModelGroup(group: LocalModelGroup): Promise<string[]> {
  const location = localModelsLocation();
  if (location.source !== "downloaded") return [];
  const now = Date.now();
  const prev = lastRepairAt.get(group);
  if (prev != null && now - prev < MODEL_REPAIR_COOLDOWN_MS) return [];
  lastRepairAt.set(group, now);

  const manifest = localModelManifest();
  const checked = readChecked(location);
  const corrupted: string[] = [];
  for (const file of filesOf(manifest, group)) {
    const dest = modelFilePath(location.dir, file);
    if (!existsSync(dest)) {
      delete checked[file.path];
      corrupted.push(file.path);
      continue;
    }
    if (sizeOf(dest) !== file.bytes || (await fileSha256(dest)) !== file.sha256) {
      rmSync(dest, { force: true });
      delete checked[file.path];
      corrupted.push(file.path);
    }
  }
  if (corrupted.length > 0) {
    mkdirSync(location.dir, { recursive: true });
    writeChecked(location, checked);
    log.warn({ module: MODULE, group, corrupted }, "Detected corrupted local model files; scheduling re-download");
    track("local_models_repair_triggered", { group, corrupted_count: corrupted.length });
    startLocalModelDownload();
  }
  return corrupted;
}

/** Reset cooldown and cancel any test-triggered background download (for tests). */
export function clearModelRepairCooldownForTest(): void {
  lastRepairAt.clear();
}

export function stopLocalModelDownloadForTest(): void {
  currentAbort?.abort(new DOMException("Test cleanup", "AbortError"));
}

/**
 * Wait until the PDF extractor's models are in place, starting the download when none runs (once: a second
 * failure is thrown). A CITEMINE_MODELS_DIR is not waited for: the extractor reports a missing file itself.
 */
export async function extractionModelsReady(signal?: AbortSignal): Promise<void> {
  let started = false;
  while (!localModelsInstalled("extraction")) {
    if (running == null) {
      if (started) {
        throw new Error(`The local PDF extraction models could not be downloaded: ${lastFailure ?? "unknown error"}`);
      }
      startLocalModelDownload();
      started = true;
      if (running == null) throw new Error("The local PDF extraction models are missing and could not be downloaded");
    }
    await abortableSleep(500, signal);
  }
}

// ── Download ──

async function download(
  location: LocalModelsLocation,
  manifest: LocalModelManifest,
  endpoints: string[],
  jobSignal: AbortSignal,
): Promise<void> {
  jobSignal.throwIfAborted();
  mkdirSync(location.dir, { recursive: true });
  const pending = missingFiles(location, manifest);
  const partBytes = pending.reduce((sum, file) => sum + sizeOf(partPath(location.dir, file)), 0);
  const pendingBytes = pending.reduce((sum, file) => sum + file.bytes, 0);
  const free = freeBytes(location.dir);
  if (free < pendingBytes - partBytes + DISK_MARGIN_BYTES) {
    throw new Error(
      `Not enough disk space for the local models in ${location.dir}: ${megabytes(free)} MB free, ${megabytes(pendingBytes - partBytes)} MB needed`,
    );
  }
  const totalBytes = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
  receivedBytes = totalBytes - pendingBytes + partBytes;
  log.info(
    { module: MODULE, files: pending.length, mb: megabytes(pendingBytes), dir: location.dir },
    "Downloading local models",
  );

  let order = endpoints;
  for (const file of pending) {
    jobSignal.throwIfAborted();
    order = await fetchFromAny(order, location, manifest, file, jobSignal);
    const checked = readChecked(location);
    checked[file.path] = file.sha256;
    writeChecked(location, checked);
    if (filesOf(manifest, file.group).every((entry) => isInstalled(location, entry, checked))) {
      log.info({ module: MODULE, group: file.group }, "Local model group ready");
      for (const listener of listeners) listener(file.group);
    }
  }
}

/** Try each endpoint in turn; the one that served the file goes first for the next. Returns that order. */
async function fetchFromAny(
  endpoints: string[],
  location: LocalModelsLocation,
  manifest: LocalModelManifest,
  file: LocalModelFile,
  jobSignal: AbortSignal,
): Promise<string[]> {
  const failures: string[] = [];
  for (const [index, endpoint] of endpoints.entries()) {
    jobSignal.throwIfAborted();
    endpointInUse = endpoint;
    const host = new URL(endpoint).host;
    const hasFallback = index + 1 < endpoints.length;
    try {
      await withRetry(() => fetchOnce(endpoint, location, manifest, file, jobSignal), {
        attempts: 3,
        baseDelayMs: 2_000,
        label: `Local model ${file.path} from ${host}`,
        signal: jobSignal,
        shouldRetry: (err) =>
          err.name !== "AbortError" && !jobSignal.aborted && !(hasFallback && isUnreachableBeforeResponse(err)),
      });
      return [endpoint, ...endpoints.filter((other) => other !== endpoint)];
    } catch (err) {
      if (jobSignal.aborted) throw err;
      failures.push(`${host}: ${errorText(err)}`);
      const next = endpoints[index + 1];
      if (next != null) {
        log.warn(
          { module: MODULE, file: file.path, err },
          `Model download from ${host} failed; trying ${new URL(next).host}`,
        );
      }
    }
  }
  throw new Error(`Could not download ${file.path}. ${failures.join("; ")}`);
}

/** One request: resume the partial file when there is one, check its size and SHA-256, then move it into place. */
async function fetchOnce(
  endpoint: string,
  location: LocalModelsLocation,
  manifest: LocalModelManifest,
  file: LocalModelFile,
  jobSignal: AbortSignal,
): Promise<void> {
  jobSignal.throwIfAborted();
  const dest = modelFilePath(location.dir, file);
  const part = partPath(location.dir, file);
  mkdirSync(dirname(dest), { recursive: true });
  let offset = sizeOf(part);
  if (offset > file.bytes) {
    rmSync(part);
    receivedBytes -= offset;
    offset = 0;
  }
  let hash = createHash("sha256");
  if (offset > 0) for await (const chunk of createReadStream(part)) hash.update(chunk as Buffer);

  if (offset < file.bytes) {
    const host = new URL(endpoint).host;
    const request = new AbortController();
    const combinedSignal = AbortSignal.any([request.signal, jobSignal]);
    let stall: NodeJS.Timeout | undefined;
    const arm = (ms = STALL_MS, makeError?: () => Error): void => {
      clearTimeout(stall);
      stall = setTimeout(
        () =>
          request.abort(makeError != null ? makeError() : new Error(`no data from ${host} for ${STALL_MS / 1000} s`)),
        ms,
      );
    };
    arm(CONNECT_TIMEOUT_MS, () => new EndpointConnectTimeoutError(host));
    try {
      const res = await http.fetch(modelFileUrl(endpoint, manifest, file), {
        headers: offset > 0 ? { Range: `bytes=${offset}-` } : {},
        signal: combinedSignal,
        timeout: REQUEST_TIMEOUT_MS,
      });
      arm();
      if (res.status === 416) {
        rmSync(part, { force: true });
        receivedBytes -= offset;
        throw new Error(`${host} refused to resume ${file.path} (HTTP 416); it starts over`);
      }
      if (res.status !== 200 && res.status !== 206)
        throw new Error(`${host} answered HTTP ${res.status} for ${file.path}`);
      // A server that ignores Range sends the whole file again.
      const append = res.status === 206 && offset > 0;
      if (!append && offset > 0) {
        receivedBytes -= offset;
        offset = 0;
        hash = createHash("sha256");
      }
      let written = offset;
      if (res.body == null) throw new Error(`${host} returned an empty response body for ${file.path}`);
      const reader = res.body.getReader();
      const cancelBody = (): void => {
        void reader.cancel().catch(() => undefined);
      };
      combinedSignal.addEventListener("abort", cancelBody, { once: true });
      try {
        await pipeline(
          async function* () {
            while (true) {
              combinedSignal.throwIfAborted();
              const { value, done } = await reader.read();
              if (done) break;
              arm();
              hash.update(value);
              written += value.byteLength;
              receivedBytes += value.byteLength;
              yield value;
            }
          },
          createWriteStream(part, { flags: append ? "a" : "w" }),
          { signal: combinedSignal },
        );
      } finally {
        combinedSignal.removeEventListener("abort", cancelBody);
        if (combinedSignal.aborted) cancelBody();
        reader.releaseLock();
      }
      if (written !== file.bytes)
        throw new Error(`${file.path} from ${host} ended at ${written} of ${file.bytes} bytes`);
    } catch (err) {
      throw request.signal.aborted && request.signal.reason instanceof Error ? request.signal.reason : err;
    } finally {
      clearTimeout(stall);
    }
  }
  const sha256 = hash.digest("hex");
  if (sha256 !== file.sha256) {
    rmSync(part, { force: true });
    receivedBytes -= file.bytes;
    throw new Error(`${file.path} does not match its SHA-256 (got ${sha256.slice(0, 12)}…); it is downloaded again`);
  }
  renameSync(part, dest);
}

// ── Files ──

function missingFiles(location: LocalModelsLocation, manifest: LocalModelManifest): LocalModelFile[] {
  const checked = readChecked(location);
  return downloadOrder(manifest).filter((file) => !isInstalled(location, file, checked));
}

/** Downloaded files count once checked against the manifest's SHA-256; a CITEMINE_MODELS_DIR's only need to exist. */
function isInstalled(location: LocalModelsLocation, file: LocalModelFile, checked: Record<string, string>): boolean {
  const path = modelFilePath(location.dir, file);
  if (location.source !== "downloaded") return existsSync(path);
  return checked[file.path] === file.sha256 && sizeOf(path) === file.bytes;
}

/** Named by the expected hash, so a partial file of another model version is never resumed. */
function partPath(dir: string, file: LocalModelFile): string {
  return `${modelFilePath(dir, file)}.${file.sha256.slice(0, 12)}.part`;
}

function readChecked(location: LocalModelsLocation): Record<string, string> {
  const path = join(location.dir, CHECKED_FILE);
  if (location.source !== "downloaded" || !existsSync(path)) return {};
  try {
    return checkedSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch (err) {
    log.warn({ module: MODULE, path, err }, "Unreadable list of checked model files; the models are downloaded again");
    return {};
  }
}

function writeChecked(location: LocalModelsLocation, checked: Record<string, string>): void {
  const path = join(location.dir, CHECKED_FILE);
  writeFileSync(`${path}.tmp`, JSON.stringify(checked, null, 2));
  renameSync(`${path}.tmp`, path);
}

function sizeOf(path: string): number {
  return existsSync(path) ? statSync(path).size : 0;
}

function freeBytes(dir: string): number {
  const stats = statfsSync(dir);
  return stats.bavail * stats.bsize;
}

function megabytes(bytes: number): number {
  return Math.round(bytes / 1_000_000);
}
