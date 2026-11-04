import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { resolveDataDir } from "@/Lib/Paths";
import { describeStartupError, StartupError } from "@/Lib/StartupError";
import type { DaemonHandle, StartServerOpts } from "@/Server";

/** Acquire ownership before importing the modules that open and maintain the databases. */
export async function startServer(opts?: StartServerOpts): Promise<DaemonHandle> {
  const dataDir = opts?.dataDir != null ? resolve(opts.dataDir) : resolveDataDir();
  mkdirSync(dataDir, { recursive: true });
  // SQLite's OS lock survives for this connection and is released even after a crash.
  const lock = new Database(join(dataDir, "daemon.lock"), { timeout: 0 });
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch (cause) {
    lock.close();
    if (describeStartupError(cause).code === "DATABASE_BUSY") {
      throw new StartupError(
        "DATA_DIRECTORY_IN_USE",
        `这份资料库已由另一个 CiteMine 进程使用。请关闭对应的 CiteMine 服务后重试。\n\n资料库位置\n${dataDir}`,
        { cause },
      );
    }
    throw cause;
  }
  const release = (): void => {
    if (lock.open) lock.close();
  };
  process.once("exit", release);
  try {
    const runtime = await import("@/Server");
    return await runtime.startServer(opts);
  } catch (cause) {
    process.removeListener("exit", release);
    release();
    const failure = describeStartupError(cause);
    if (failure.code === "DATABASE_BUSY") {
      throw new StartupError(failure.code, `${failure.message}\n\n资料库位置\n${dataDir}`, { cause });
    }
    throw cause;
  }
}
