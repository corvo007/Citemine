/**
 * Native crash reporting, through the docext addon's sentry-native (crashpad backend). A crash that
 * takes the whole process down (ONNX Runtime, NCNN, MuPDF, another native module, Node itself) gets
 * no JavaScript handler; crashpad_handler, a separate process, writes it as a minidump and uploads it
 * to the same Sentry project, release and user as the daemon's own reports.
 *
 * Only the main thread calls this: it installs crashpad for the process and touches none of the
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

/** Install crashpad (once per process) or give consent again. */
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
  } catch (err) {
    log.warn({ module: "CrashReporting", err }, "Native crash reporting could not start");
  }
}

/** Uploads off: crashpad stays installed (it cannot be removed from a running process), sends nothing. */
export async function stopNativeCrashReporting(): Promise<void> {
  if (!started) return;
  const docext = await loadDocext();
  docext.setCrashConsent(false);
}
