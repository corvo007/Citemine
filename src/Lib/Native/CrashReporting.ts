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
import { mkdirSync } from "node:fs";
import { loadDocext } from "@/Lib/Native/Docext";
import { resolveDataDir } from "@/Lib/Paths";
import { log } from "@/Lib/Logger";

export interface NativeCrashOptions {
  dsn: string;
  release: string;
  environment: string;
  userId: string;
  tags: Record<string, string>;
}

let started = false;

/**
 * Zero the named variables' values where the process received them, so a minidump of this process
 * does not carry them; the caller deletes them from process.env afterwards. False when the runtime
 * cannot (it then still deletes them, which is all a JavaScript program can do).
 */
export async function scrubNativeEnvironment(names: string[]): Promise<boolean> {
  if (names.length === 0) return true;
  try {
    const docext = await loadDocext();
    return docext.scrubEnvironmentValues(names) != null;
  } catch (err) {
    log.warn({ module: "CrashReporting", err }, "Cannot load docext to clear environment values");
    return false;
  }
}

/** Start sentry-crash (once per process) or give consent again. */
export async function startNativeCrashReporting(options: NativeCrashOptions): Promise<void> {
  try {
    const docext = await loadDocext();
    const databasePath = join(resolveDataDir(), "crash-reports");
    mkdirSync(databasePath, { recursive: true });
    const ok = docext.startCrashReporting({ ...options, databasePath });
    if (!ok) {
      log.warn({ module: "CrashReporting" }, "Native crash reporting unavailable in this docext runtime");
      return;
    }
    if (!started) log.info({ module: "CrashReporting", databasePath }, "Native crash reporting on");
    started = true;
    for (const tags of pendingTags.splice(0)) docext.setCrashTags(tags);
  } catch (err) {
    log.warn({ module: "CrashReporting", err }, "Native crash reporting could not start");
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

/** Uploads off: sentry-crash keeps running (it cannot be removed from a running process), sends nothing. */
export async function stopNativeCrashReporting(): Promise<void> {
  if (!started) return;
  const docext = await loadDocext();
  docext.setCrashConsent(false);
}
