import { app } from "electron";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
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

export type Backend = { origin: string; started: boolean; dataDir: string };
export class BackendStartupError extends Error {}

/** Runs the bundled SEA's `serve --daemon --json`: reuse, replace or start the daemon. */
export async function connectBackend(): Promise<Backend> {
  const directory = app.isPackaged
    ? join(process.resourcesPath, "citemine")
    : (process.env.CITEMINE_DESKTOP_SEA_DIR ?? join(app.getAppPath(), "..", "release-sea", "citemine"));
  const binary = join(directory, process.platform === "win32" ? "citemine.exe" : "citemine");
  if (!app.isPackaged && !existsSync(binary)) {
    throw new BackendStartupError(
      `The development shell needs a built CiteMine service. Run yarn build:sea in the repository root, then reopen.\n\nExpected\n${binary}`,
    );
  }
  // The shell's Electron version, for the service's diagnostics (Lib/Telemetry/SystemInfo).
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CITEMINE_HOST: "127.0.0.1",
    CITEMINE_ELECTRON_VERSION: process.versions.electron,
  };
  if (process.platform === "win32") {
    const crtDir = join(directory, "node_modules", "@citemine", "docext-win32-x64");
    const currentPath = env.PATH ?? "";
    if (!currentPath.toLowerCase().includes(crtDir.toLowerCase())) {
      env.PATH = currentPath.length > 0 ? `${crtDir};${currentPath}` : crtDir;
    }
  }
  if (app.isPackaged) env.CITEMINE_RESOURCES_DIR = join(directory, "assets");
  delete env.CITEMINE_ROLE;
  let result: z.infer<typeof bootstrapSchema>;
  try {
    const { stdout } = await run(binary, ["serve", "--daemon", "--json"], {
      cwd: directory,
      env,
      windowsHide: true,
      // Longer than the launcher's own wait for the daemon (60 s, DaemonClient.ts) plus its own start (~7 s seen).
      timeout: 90_000,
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
    let message = "Unable to start the CiteMine service. Try again, or choose View Logs for details.";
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
    throw new BackendStartupError(
      "The CiteMine interface and bundled service have different versions. Reinstall the complete CiteMine app and try again.",
    );
  }
  // Opening it would show the daemon's JSON 404. It may be running tasks, so it is left alone.
  if (!result.frontend) {
    throw new BackendStartupError(
      `This data directory is in use by a development service that does not serve the desktop interface. Stop that service and reopen CiteMine.\n\nData directory\n${result.dataDir}`,
    );
  }
  return { origin: `http://127.0.0.1:${result.port}`, started: result.started, dataDir: result.dataDir };
}
