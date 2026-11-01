import { app } from "electron";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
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

export type Backend = { origin: string; started: boolean };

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
    throw new Error(`无法启动 CiteMine 后端。${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
  // The daemon runs from here on: what follows says why this one cannot be used, not that it failed to start.
  if (result.version !== app.getVersion()) {
    throw new Error(
      `Desktop ${app.getVersion()} / SEA ${result.version} version mismatch. Logs: ${join(result.dataDir, "logs")}`,
    );
  }
  // Opening it would show the daemon's JSON 404. It may be running tasks, so it is left alone.
  if (!result.frontend) {
    throw new Error(
      `端口 ${result.port} 上已有一个使用同一数据目录（${result.dataDir}）的 CiteMine 后端在运行，但它不提供界面` +
        "（开发版的界面由 Vite 提供），桌面版无法使用它。它可能正在运行任务，所以没有被停止或替换。" +
        "请先结束它（停止 yarn dev，或运行 citemine stop），再打开 CiteMine。",
    );
  }
  return { origin: `http://127.0.0.1:${result.port}`, started: result.started };
}
