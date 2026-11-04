import { app } from "electron";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { appendFileSync, mkdirSync } from "node:fs";
import { z } from "zod";

const run = promisify(execFile);
const bootstrapSchema = z.object({
  port: z.number().int().min(1).max(65535),
  version: z.string().min(1),
  /** This call started (or replaced) the daemon, so a page loaded earlier talks to a new process. */
  started: z.boolean(),
  /** The daemon serves the pages; a development daemon on the same port and data dir is reused but has none. */
  frontend: z.boolean(),
  dataDir: z.string().min(1),
});
const bootstrapErrorSchema = z.object({ error: z.object({ message: z.string().min(1) }) });
const commandErrorSchema = z.object({ stdout: z.string() });

export type Backend = { origin: string; started: boolean };
export class BackendStartupError extends Error {}

/** Runs the bundled SEA's `serve --daemon --json`: reuse, replace or start the daemon. */
export async function connectBackend(): Promise<Backend> {
  const directory = app.isPackaged
    ? join(process.resourcesPath, "citemine")
    : (process.env.CITEMINE_DESKTOP_SEA_DIR ?? join(app.getAppPath(), "..", "release-sea", "citemine"));
  const binary = join(directory, process.platform === "win32" ? "citemine.exe" : "citemine");
  const env: NodeJS.ProcessEnv = { ...process.env, CITEMINE_HOST: "127.0.0.1" };
  if (app.isPackaged) env.CITEMINE_RESOURCES_DIR = join(directory, "assets");
  delete env.CITEMINE_ROLE;
  let result: z.infer<typeof bootstrapSchema>;
  try {
    const { stdout } = await run(binary, ["serve", "--daemon", "--json"], {
      cwd: directory,
      env,
      windowsHide: true,
      timeout: 45_000,
      maxBuffer: 1024 * 1024,
    });
    result = bootstrapSchema.parse(JSON.parse(stdout));
  } catch (cause) {
    const command = commandErrorSchema.safeParse(cause);
    const logDir = app.getPath("logs");
    try {
      mkdirSync(logDir, { recursive: true });
      appendFileSync(
        join(logDir, "startup.log"),
        `${new Date().toISOString()}\n${String(cause)}\n${command.success ? command.data.stdout : ""}\n`,
      );
    } catch (logError) {
      console.error("Cannot write CiteMine startup log", logError);
    }
    let message = "CiteMine 服务暂时无法启动。请重试，或选择「查看日志」了解详细原因。";
    if (command.success && command.data.stdout.trim().length > 0) {
      try {
        const failure = bootstrapErrorSchema.safeParse(JSON.parse(command.data.stdout));
        if (failure.success) message = failure.data.error.message;
      } catch (parseError) {
        console.error("Invalid CiteMine startup response", parseError);
      }
    }
    throw new BackendStartupError(message, { cause });
  }
  // The daemon runs from here on: what follows says why this one cannot be used, not that it failed to start.
  if (result.version !== app.getVersion()) {
    throw new BackendStartupError("CiteMine 的界面与内置服务版本不一致。请重新安装完整的 CiteMine 应用后重试。");
  }
  // Opening it would show the daemon's JSON 404. It may be running tasks, so it is left alone.
  if (!result.frontend) {
    throw new BackendStartupError(
      `这份资料库正在由开发版 CiteMine 使用。请先结束开发服务，再重新打开桌面版。\n\n资料库位置\n${result.dataDir}`,
    );
  }
  return { origin: `http://127.0.0.1:${result.port}`, started: result.started };
}
