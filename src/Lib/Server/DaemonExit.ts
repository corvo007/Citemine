import {
  appendFileSync,
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { resolveDataDir } from "@/Lib/Paths";
import { daemonExitSchema, type DaemonExit } from "@/Types/Daemon";

/** The latest unclean daemon exit, until the user dismisses it. */
export function daemonExitPath(): string {
  return join(resolveDataDir(), "daemon.last-exit.json");
}

/** Every unclean exit, one JSON line each, kept with the other logs. */
export function daemonExitLogPath(): string {
  return join(resolveDataDir(), "logs", "daemon-exit.log");
}

/** The daemon's stderr, written afresh at each start. */
export function daemonStderrPath(): string {
  return join(resolveDataDir(), "logs", "daemon-stderr.log");
}

const STDERR_TAIL_BYTES = 8 * 1024;

/** Read the tail of a file from a single fd to avoid TOCTOU races during log rotation. */
export function readTailInfo(
  path: string,
  bytes = STDERR_TAIL_BYTES,
): { exists: boolean; content: string; truncated: boolean } {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === "ENOENT") {
      return { exists: false, content: "", truncated: false };
    }
    throw err;
  }
  try {
    const size = fstatSync(fd).size;
    if (size === 0) return { exists: true, content: "", truncated: false };
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    const bytesRead = readSync(fd, buffer, 0, length, size - length);
    return { exists: true, content: buffer.subarray(0, bytesRead).toString("utf8"), truncated: size > bytes };
  } finally {
    closeSync(fd);
  }
}

/** The last few KB of a file, decoded leniently: a cut can fall inside a UTF-8 sequence. */
export function readTail(path: string, bytes = STDERR_TAIL_BYTES): string {
  return readTailInfo(path, bytes).content;
}

export function recordDaemonExit(exit: DaemonExit): void {
  const record = daemonExitSchema.parse(exit);
  writeFileSync(daemonExitPath(), JSON.stringify(record));
  appendFileSync(daemonExitLogPath(), `${JSON.stringify(record)}\n`);
}

export function readDaemonExit(): DaemonExit | null {
  const path = daemonExitPath();
  if (!existsSync(path)) return null;
  return daemonExitSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

export function dismissDaemonExit(): void {
  rmSync(daemonExitPath(), { force: true });
}
