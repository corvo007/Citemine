import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { log } from "@/Lib/Logger";
import { resolveTelemetryDir } from "@/Lib/Paths";
import { isTelemetryDebug, telemetryKeys } from "@/Lib/Telemetry/Config";
import { redactor, scrubJson, type Json } from "@/Lib/Telemetry/Scrub";
import { isTelemetryActive, releaseName } from "@/Lib/Telemetry/Telemetry";
import { ensureInstallId } from "@/Lib/Telemetry/State";
import type { RunKind } from "@/Types/Telemetry";

/**
 * Files for the run collector (collector/, a Cloudflare Worker that writes to R2), gzipped JSON:
 *
 * - a run file for each finished search, Deep Research run and follow-up, while telemetry is on: the
 *   question, plan, papers found with their scores, timings and the pipeline trace, without the answer,
 *   the report or passage text;
 * - a feedback file when the user rates a result, telemetry on or off: the rating and the whole run,
 *   answer, report and evidence passages included, linked to the run files by the run's ID.
 *
 * The open-source client holds no storage credential: the collector checks the file and the install ID
 * and writes it. Credentials are taken out first. Files wait in `<telemetryDir>/telemetry-outbox/` until the
 * collector took them, so a file queued offline or just before a quit is sent at the next start.
 */

const OUTBOX = "telemetry-outbox";
/** The collector's own limit on one file (compressed). */
const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** What the outbox may hold while the collector is unreachable; the oldest files go first. */
const MAX_OUTBOX_BYTES = 200 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 60_000;
const RETRY_INTERVAL_MS = 10 * 60_000;

function outboxDir(): string {
  return join(resolveTelemetryDir(), OUTBOX);
}

let sending: Promise<void> | null = null;
/** A file was queued during the running send. */
let again = false;
let timer: NodeJS.Timeout | null = null;

export interface RunFile {
  kind: RunKind;
  /**
   * The run's, turn's or feedback's ID with a suffix that tells its executions or submissions apart
   * (Runs.ts, Feedback.ts); with the install ID it names the file in the bucket.
   */
  id: string;
  /** The search mode, "follow_up" or "feedback": a folder in the bucket. */
  mode: string;
  body: Json;
}

/**
 * The queued files, oldest first. Each is named `<queued at>_<key, URI-encoded>`: the order of arrival
 * and the key the collector stores it under, whose first folder says whether it is feedback.
 */
function queued(): Array<{ path: string; key: string }> {
  const dir = outboxDir();
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") return [];
    throw err;
  }
  return names
    .filter((name) => name.endsWith(".json.gz"))
    .sort()
    .map((name) => ({ path: join(dir, name), key: decodeURIComponent(name.slice(name.indexOf("_") + 1)) }));
}

/** This build sends files: it has a collector, or debug mode prints them. */
export function sendsRunFiles(): boolean {
  return telemetryKeys().runCollectorUrl.length > 0 || isTelemetryDebug();
}

/**
 * Queue a file and send what is queued; never awaited by the run, never throws. Returns its key, or null
 * when this build sends none or the file could not be queued (over the size limit, a write failure).
 */
export function queueRunFile(file: RunFile): string | null {
  if (!sendsRunFiles()) return null;
  try {
    const installId = ensureInstallId();
    const key = `${file.mode}/${new Date().toISOString().slice(0, 10)}/${installId}/${file.id}.json.gz`;
    const body = scrubJson(
      { schema: 1, release: releaseName(), installId, kind: file.kind, id: file.id, key, run: file.body },
      redactor(),
    );
    const gz = gzipSync(Buffer.from(JSON.stringify(body), "utf8"));
    if (isTelemetryDebug()) {
      process.stderr.write(`[telemetry] run file ${key} (${gz.byteLength} bytes gzipped)\n`);
      return key;
    }
    if (gz.byteLength > MAX_FILE_BYTES) {
      log.warn({ module: "Telemetry", key, bytes: gz.byteLength }, "Run file over the collector's limit; not sent");
      return null;
    }
    const dir = outboxDir();
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${Date.now()}_${encodeURIComponent(key)}`);
    writeFileSync(`${path}.tmp`, gz);
    renameSync(`${path}.tmp`, path);
    trimOutbox();
    void flushRunFiles();
    return key;
  } catch (err) {
    log.warn({ module: "Telemetry", err, id: file.id }, "Run file not queued");
    return null;
  }
}

function trimOutbox(): void {
  const files = queued().map((file) => ({ ...file, size: statSync(file.path).size }));
  let total = files.reduce((sum, file) => sum + file.size, 0);
  for (const file of files) {
    if (total <= MAX_OUTBOX_BYTES) break;
    total -= file.size;
    rmSync(file.path, { force: true });
    log.warn({ module: "Telemetry", key: file.key }, "Run file outbox full; oldest file dropped");
  }
}

/**
 * Send every queued file, one at a time; a failure leaves the rest for the next try. A file queued while
 * a send is running is picked up by one more pass right after it, not by the next timer.
 */
export function flushRunFiles(): Promise<void> {
  if (sending != null) {
    again = true;
    return sending;
  }
  sending = (async () => {
    do {
      again = false;
      await sendAll();
    } while (again);
  })().finally(() => {
    sending = null;
  });
  return sending;
}

async function sendAll(): Promise<void> {
  const { runCollectorUrl } = telemetryKeys();
  if (runCollectorUrl.length === 0) return;
  // Decided here, where files leave: telemetry turned off by an environment variable (DO_NOT_TRACK, CI)
  // never starts, so the switch-off that drops run files never runs, and a run file queued by an earlier
  // session would be sent.
  if (!isTelemetryActive()) dropQueuedRunFiles();
  for (const { path, key } of queued()) {
    try {
      const response = await fetch(new URL("/runs", runCollectorUrl), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Encoding": "gzip",
          "X-CiteMine-Install": ensureInstallId(),
          "X-CiteMine-Key": key,
          "X-CiteMine-Release": releaseName(),
        },
        body: readFileSync(path),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      // 4xx other than a rate limit is final (the collector refused this file); retrying would not change it.
      if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429)) {
        if (!response.ok)
          log.warn({ module: "Telemetry", key, status: response.status }, "Run collector refused a file");
        rmSync(path, { force: true });
        continue;
      }
      throw new Error(`HTTP ${response.status}`);
    } catch (err) {
      log.debug({ module: "Telemetry", key, err }, "Run file not delivered; kept for the next try");
      return;
    }
  }
}

/**
 * Send what is queued now and retry every few minutes. Started at boot whatever the telemetry switch
 * says: a feedback file is the user's own choice to send, so it goes even with telemetry off.
 */
export function startRunUploads(): void {
  if (timer != null) return;
  void flushRunFiles();
  timer = setInterval(() => void flushRunFiles(), RETRY_INTERVAL_MS);
  timer.unref();
}

export function stopRunUploads(): void {
  if (timer != null) clearInterval(timer);
  timer = null;
}

/** Telemetry was turned off: the queued run files go unsent; feedback files the user submitted stay. */
export function dropQueuedRunFiles(): void {
  for (const file of queued()) if (!file.key.startsWith("feedback/")) rmSync(file.path, { force: true });
}
