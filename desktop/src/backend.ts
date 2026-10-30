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
  try {
    const { stdout } = await run(binary, ["serve", "--daemon", "--json"], {
      cwd: directory,
      env,
      windowsHide: true,
      timeout: 45_000,
      maxBuffer: 1024 * 1024,
    });
    const result = bootstrapSchema.parse(JSON.parse(stdout));
    if (result.version !== app.getVersion()) {
      throw new Error(
        `Desktop ${app.getVersion()} / SEA ${result.version} version mismatch. Logs: ${join(result.dataDir, "logs")}`,
      );
    }
    return { origin: `http://127.0.0.1:${result.port}`, started: result.started };
  } catch (cause) {
    throw new Error(`无法启动 CiteMine 后端。${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
}
