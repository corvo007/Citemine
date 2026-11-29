import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { log } from "@/Lib/Logger";
import { resolveDataDir } from "@/Lib/Paths";
import { isTelemetryDebug, telemetryKeys } from "@/Lib/Telemetry/Config";
import { redactor, scrubJson, type Json } from "@/Lib/Telemetry/Scrub";
import { activeInstallId, releaseName } from "@/Lib/Telemetry/Telemetry";
import type { RunKind } from "@/Types/Telemetry";

/**
 * Run files: each finished search, Deep Research run and follow-up as one gzipped JSON file (question,
 * plan, evidence with passages, answer or report, timings, Deep Research's event log), sent to the run
 * collector (collector/, a Cloudflare Worker that writes to R2). The open-source client holds no
 * storage credential: the collector checks the file and the install ID and writes it. Credentials are
 * taken out first, like everything telemetry sends.
 *
 * Files are written to `<dataDir>/telemetry-outbox/` before sending and removed once the collector took
 * them, so a run finished offline or just before a quit is sent at the next start. The outbox is bounded.
 */

const OUTBOX = "telemetry-outbox";
/** The collector's own limit on one file (compressed). */
const MAX_FILE_BYTES = 8 * 1024 * 1024;
/** What the outbox may hold while the collector is unreachable; the oldest files go first. */
const MAX_OUTBOX_BYTES = 200 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 60_000;
const RETRY_INTERVAL_MS = 10 * 60_000;

function outboxDir(): string {
  return join(resolveDataDir(), OUTBOX);
}

let sending: Promise<void> | null = null;
let timer: NodeJS.Timeout | null = null;

export interface RunFile {
  kind: RunKind;
  /** The query or follow-up ID; with the install ID it names the file in the bucket. */
  id: string;
  /** The search mode or "follow_up": a folder in the bucket. */
  mode: string;
  body: Json;
}

/** Queue a run's file and send what is queued; never awaited by the run, never throws. */
export function queueRunFile(file: RunFile): string | null {
  const installId = activeInstallId();
  if (installId == null) return null;
  const { runCollectorUrl } = telemetryKeys();
  if (runCollectorUrl.length === 0 && !isTelemetryDebug()) return null;
  try {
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
    const name = `${Date.now()}-${file.id.replace(/[^A-Za-z0-9_-]/g, "_")}.json.gz`;
    // The collector reads the key from this header; the file name keeps the order of arrival.
    writeFileSync(join(dir, `${name}.tmp`), gz);
    writeFileSync(join(dir, `${name}.key`), key);
    renameSync(join(dir, `${name}.tmp`), join(dir, name));
    trimOutbox(dir);
    void flushRunFiles();
    return key;
  } catch (err) {
    log.warn({ module: "Telemetry", err, id: file.id }, "Run file not queued");
    return null;
  }
}

function trimOutbox(dir: string): void {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json.gz"))
    .sort();
  let total = files.reduce((sum, name) => sum + statSync(join(dir, name)).size, 0);
  for (const name of files) {
    if (total <= MAX_OUTBOX_BYTES) break;
    total -= statSync(join(dir, name)).size;
    rmSync(join(dir, name), { force: true });
    rmSync(join(dir, `${name}.key`), { force: true });
    log.warn({ module: "Telemetry", file: name }, "Run file outbox full; oldest file dropped");
  }
}

/** Send every queued file, one at a time; a failure leaves the rest for the next try. */
export function flushRunFiles(): Promise<void> {
  if (sending != null) return sending;
  sending = sendAll().finally(() => {
    sending = null;
  });
  return sending;
}

async function sendAll(): Promise<void> {
  const { runCollectorUrl } = telemetryKeys();
  const installId = activeInstallId();
  if (runCollectorUrl.length === 0 || installId == null) return;
  const dir = outboxDir();
  let names: string[];
  try {
    names = readdirSync(dir)
      .filter((name) => name.endsWith(".json.gz"))
      .sort();
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") return;
    throw err;
  }
  for (const name of names) {
    const path = join(dir, name);
    const key = readFileSync(`${path}.key`, "utf8");
    try {
      const response = await fetch(new URL("/runs", runCollectorUrl), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Encoding": "gzip",
          "X-CiteMine-Install": installId,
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
        rmSync(`${path}.key`, { force: true });
        continue;
      }
      throw new Error(`HTTP ${response.status}`);
    } catch (err) {
      log.debug({ module: "Telemetry", key, err }, "Run file not delivered; kept for the next try");
      return;
    }
  }
}

/** Retry what is queued every few minutes while telemetry is on. */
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
