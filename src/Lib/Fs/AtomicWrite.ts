/**
 * Cross-platform atomic file writes with fsync, unique temp names, failure cleanup,
 * and Windows EPERM/EBUSY/EACCES rename retries (modeled on yetone/magpie steady.go).
 */

import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";

const WINDOWS_RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const WINDOWS_MAX_RETRIES = 20;
const WINDOWS_RETRY_DELAY_MS = 25;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function errorCode(err: unknown): string | undefined {
  return err instanceof Error && "code" in err && typeof err.code === "string" ? err.code : undefined;
}

export interface AtomicWriteOptions {
  /** Optional POSIX file mode (e.g. `0o600`) to preserve or enforce on the written file. */
  mode?: number;
}

/**
 * Writes `content` to `targetPath` atomically:
 *   1. Creates a unique temp file beside `targetPath`
 *   2. Writes bytes and calls `fsyncSync` before closing
 *   3. Renames into place with Windows transient-lock retries
 *   4. Removes the temp file on any failure
 */
export function writeFileAtomicSync(targetPath: string, content: string, opts: AtomicWriteOptions = {}): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  let fd: number | null = null;
  try {
    fd = openSync(tmp, "wx", opts.mode ?? 0o644);
    writeSync(fd, content, 0, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    if (opts.mode != null) {
      try {
        chmodSync(tmp, opts.mode);
      } catch {
        /* chmod may be a no-op on some filesystems */
      }
    }
    renameWithWindowsRetrySync(tmp, targetPath);
  } catch (err) {
    if (fd != null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
    rmSync(tmp, { force: true });
    throw err;
  }
}

export function renameWithWindowsRetrySync(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = errorCode(err);
      const retryable = process.platform === "win32" && code != null && WINDOWS_RETRY_CODES.has(code);
      if (!retryable || attempt >= WINDOWS_MAX_RETRIES) throw err;
      sleepSync(WINDOWS_RETRY_DELAY_MS);
    }
  }
}
