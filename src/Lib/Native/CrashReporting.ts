/**
 * Native crash reporting, through the docext addon's sentry-native (native backend). A crash that
 * takes the whole process down (ONNX Runtime, MuPDF, another native module, Node itself) gets
 * no JavaScript handler; sentry-crash, a separate process, walks its stacks and uploads the event at
 * once to the same Sentry project, release and user as the daemon's own reports. No minidump is
 * written, so no process memory leaves the machine.
 *
 * Its signal handler sits in front of V8's, which on macOS turns WebAssembly out-of-bounds accesses
 * into exceptions through the same signals: the daemon is started with --disable-wasm-trap-handler
 * (Lib/Server/DaemonSpawn.ts, scripts/build-sea.mjs) so those stay exceptions.
 *
 * Only the main thread calls this: it starts sentry-crash for the process and touches none of the
 * addon's models or MuPDF context, which stay on the extraction thread. The addon is loaded here once,
 * which takes a few milliseconds; a runtime without these exports (docext before 0.5.1) is reported
 * and skipped.
 */

import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadDocext } from "@/Lib/Native/Docext";
import { resolveTelemetryDir } from "@/Lib/Paths";
import { log } from "@/Lib/Logger";
import { sentryCapture } from "@/Lib/Telemetry/Sentry";

export interface NativeCrashOptions {
  dsn: string;
  release: string;
  environment: string;
  userId: string;
  tags: Record<string, string>;
}

let started = false;

const SYSTEM_CA_PATHS = ["/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt"];

/**
 * sentry-native uses libcurl directly and ignores Node's `NODE_EXTRA_CA_CERTS`. When a user runs
 * behind a corporate proxy or custom CA without `CURL_CA_BUNDLE`/`SSL_CERT_FILE`, combine system
 * roots with `NODE_EXTRA_CA_CERTS` so native crash uploads verify TLS cleanly.
 */
function ensureNativeCaBundle(databasePath: string): void {
  if ((process.env["CURL_CA_BUNDLE"] ?? "").length > 0 || (process.env["SSL_CERT_FILE"] ?? "").length > 0) return;
  const extraCaPath = (process.env["NODE_EXTRA_CA_CERTS"] ?? "").trim();
  if (extraCaPath.length === 0 || !existsSync(extraCaPath)) return;
  try {
    const extraPem = readFileSync(extraCaPath, "utf8");
    const systemPath = SYSTEM_CA_PATHS.find((candidate) => existsSync(candidate));
    if (systemPath == null) {
      process.env["CURL_CA_BUNDLE"] = extraCaPath;
      process.env["SSL_CERT_FILE"] = extraCaPath;
      return;
    }
    const bundlePath = join(databasePath, "ca-bundle.pem");
    const combined = `${readFileSync(systemPath, "utf8")}\n${extraPem}\n`;
    writeFileSync(bundlePath, combined, { encoding: "utf8", mode: 0o600 });
    process.env["CURL_CA_BUNDLE"] = bundlePath;
    process.env["SSL_CERT_FILE"] = bundlePath;
  } catch (err) {
    log.debug({ module: "CrashReporting", err }, "Could not prepare native CA bundle");
  }
}

/** Start sentry-crash (once per process); follows Sentry availability and runs until exit. */
export async function startNativeCrashReporting(options: NativeCrashOptions): Promise<void> {
  try {
    const docext = await loadDocext();
    const databasePath = join(resolveTelemetryDir(), "crash-reports");
    mkdirSync(databasePath, { recursive: true });
    ensureNativeCaBundle(databasePath);
    const ok = docext.startCrashReporting({ ...options, databasePath });
    if (!ok) {
      log.warn({ module: "CrashReporting" }, "Native crash reporting unavailable in this docext runtime");
      sentryCapture(new Error("Native crash reporting unavailable in docext runtime"), {
        tags: { area: "native:crash_reporting_init" },
        level: "warning",
      });
      return;
    }
    if (!started) log.info({ module: "CrashReporting", databasePath }, "Native crash reporting on");
    started = true;
    for (const tags of pendingTags.splice(0)) docext.setCrashTags(tags);
  } catch (err) {
    log.warn({ module: "CrashReporting", err }, "Native crash reporting could not start");
    sentryCapture(err, {
      tags: { area: "native:crash_reporting_init" },
      level: "warning",
    });
  }
}

const pendingTags: Array<Record<string, string>> = [];

/** Tags for later native crash reports (machine, backends); held until crash reporting has started. */
export function setNativeCrashTags(tags: Record<string, string>): void {
  if (!started) {
    pendingTags.push(tags);
    return;
  }
  void loadDocext().then(
    (docext) => docext.setCrashTags(tags),
    (err: unknown) => log.debug({ module: "CrashReporting", err }, "Crash tags not set"),
  );
}

/** Update the active native operation tag for C++ crash reports (only once crash reporting has started). */
export function setNativeOpTag(op: string, extra?: Record<string, string>): void {
  if (!started) return;
  setNativeCrashTags({ native_op: op, ...extra });
}
