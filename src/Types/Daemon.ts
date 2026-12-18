import { z } from "zod";

export const daemonHealthSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("citemine"),
  version: z.string().min(1),
  /** Release build id; `null` for development builds. */
  build: z.string().min(1).nullable(),
  dataDir: z.string().min(1),
  /** Whether it serves the web pages (a development daemon does not; Vite does). */
  frontend: z.boolean(),
  /** Whether API endpoints require a Bearer token (CITEMINE_AUTH_TOKEN). */
  authRequired: z.boolean().optional(),
});
export type DaemonHealth = z.infer<typeof daemonHealthSchema>;

/**
 * The supervisor's record of a daemon that ended other than by a clean exit (idle shutdown, `stop`):
 * a native crash leaves no log of its own, so this is the only trace of why it went.
 */
export const daemonExitSchema = z.object({
  /** The process exit code (Windows exception codes as unsigned, e.g. 0xC06D007E); null when a signal ended it. */
  exitCode: z.number().int().nullable(),
  signal: z.string().nullable(),
  startedAt: z.iso.datetime(),
  exitedAt: z.iso.datetime(),
  /** The end of what the daemon wrote to stderr: warnings, errors and a native library's last words. */
  stderrTail: z.string(),
});
export type DaemonExit = z.infer<typeof daemonExitSchema>;

/** Shared startup protocol. Messages use English until a client localizes the stable code. */
export const startupErrorSchema = z.object({
  code: z.enum([
    "DATA_DIRECTORY_IN_USE",
    "DATABASE_BUSY",
    "DATA_NEWER_THAN_APP",
    "PORT_IN_USE",
    "SERVICE_INCOMPATIBLE",
    "SERVICE_BUSY",
    "START_TIMEOUT",
    "START_FAILED",
  ]),
  message: z.string().min(1),
  details: z.string().optional(),
});
export type StartupFailure = z.infer<typeof startupErrorSchema>;

export const daemonExitActionSchema = z.object({ action: z.literal("dismiss") }).strict();

export const daemonLogSourceSchema = z.enum(["app", "stderr", "exit"]);
export type DaemonLogSource = z.infer<typeof daemonLogSourceSchema>;

export const daemonLogLevelFilterSchema = z.enum(["all", "warn", "error"]);
export type DaemonLogLevelFilter = z.infer<typeof daemonLogLevelFilterSchema>;

export const daemonLogLevelSchema = z.enum(["debug", "info", "warn", "error", "fatal", "raw"]);
export type DaemonLogLevel = z.infer<typeof daemonLogLevelSchema>;

export const daemonLogEntrySchema = z.object({
  time: z.string().nullable(),
  level: daemonLogLevelSchema,
  module: z.string().nullable(),
  message: z.string(),
});
export type DaemonLogEntry = z.infer<typeof daemonLogEntrySchema>;

export const daemonRuntimeModeSchema = z.enum(["dev", "bundle", "release", "sea"]);
export type DaemonRuntimeMode = z.infer<typeof daemonRuntimeModeSchema>;

export const daemonEnvironmentSchema = z.object({
  version: z.string().min(1),
  build: z.string().min(1).nullable(),
  commitHash: z.string().min(1).nullable(),
  builtAt: z.string().min(1).nullable(),
  runtimeMode: daemonRuntimeModeSchema,
  platform: z.string().min(1),
  arch: z.string().min(1),
  osRelease: z.string().min(1),
  nodeVersion: z.string().min(1),
});
export type DaemonEnvironment = z.infer<typeof daemonEnvironmentSchema>;

export const daemonAboutDependencySchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
});
export type DaemonAboutDependency = z.infer<typeof daemonAboutDependencySchema>;

export const daemonAboutPathsSchema = z.object({
  dataDir: z.string().min(1),
  databasePath: z.string().min(1),
  logDir: z.string().min(1),
  resourcesDir: z.string().min(1),
  execPath: z.string().min(1),
});
export type DaemonAboutPaths = z.infer<typeof daemonAboutPathsSchema>;

export const daemonAboutSchema = z.object({
  environment: daemonEnvironmentSchema,
  license: z.string().min(1),
  repositoryUrl: z.string().url(),
  releasesUrl: z.string().url(),
  dependencies: z.array(daemonAboutDependencySchema),
  paths: daemonAboutPathsSchema,
});
export type DaemonAbout = z.infer<typeof daemonAboutSchema>;

export const daemonLogsQuerySchema = z
  .object({
    source: daemonLogSourceSchema.default("app"),
    level: daemonLogLevelFilterSchema.default("all"),
    limit: z.coerce.number().int().min(1).max(500).default(200),
    export: z.enum(["true", "false"]).optional(),
  })
  .strict();
export type DaemonLogsQuery = z.infer<typeof daemonLogsQuerySchema>;

export const daemonLogsResponseSchema = z.object({
  environment: daemonEnvironmentSchema,
  source: daemonLogSourceSchema,
  fileName: z.string().nullable(),
  entries: z.array(daemonLogEntrySchema),
  totalLines: z.number().int().min(0),
  truncated: z.boolean(),
});
export type DaemonLogsResponse = z.infer<typeof daemonLogsResponseSchema>;

export const daemonDiagnosticsExportSchema = z.object({
  fileName: z.string().min(1),
  content: z.string(),
  environment: daemonEnvironmentSchema,
});
export type DaemonDiagnosticsExport = z.infer<typeof daemonDiagnosticsExportSchema>;

/** Active vs configured data directory; changes take effect on the next startup. */
export const daemonDataDirStateSchema = z.object({
  active: z.string().min(1),
  configured: z.string().min(1),
  defaultDir: z.string().min(1),
  lockedByEnv: z.boolean(),
  lockedReason: z.enum(["env", "remote", "container"]).nullable().optional(),
  cloudSyncProvider: z.string().nullable().optional(),
  pendingRestart: z.boolean(),
});
export type DaemonDataDirState = z.infer<typeof daemonDataDirStateSchema>;

export const daemonDataDirUpdateSchema = z
  .object({
    /** Absolute path to use after restart, or null to reset to the default directory. */
    dataDir: z.string().trim().min(1).nullable(),
  })
  .strict();
export type DaemonDataDirUpdate = z.infer<typeof daemonDataDirUpdateSchema>;

export const daemonUpdateCheckQuerySchema = z
  .object({
    force: z.enum(["true", "false"]).optional(),
  })
  .strict();
export type DaemonUpdateCheckQuery = z.infer<typeof daemonUpdateCheckQuerySchema>;

export const daemonUpdateDeploymentKindSchema = z.enum(["docker", "desktop_or_sea", "dev"]);
export type DaemonUpdateDeploymentKind = z.infer<typeof daemonUpdateDeploymentKindSchema>;

export const daemonUpdateCheckSchema = z.object({
  currentVersion: z.string().min(1),
  latestVersion: z.string().min(1).nullable(),
  hasUpdate: z.boolean(),
  releaseUrl: z.string().url(),
  releaseNotesUrl: z.string().url().nullable(),
  publishedAt: z.string().nullable(),
  deploymentKind: daemonUpdateDeploymentKindSchema,
  checkedAt: z.string(),
  error: z.string().nullable(),
});
export type DaemonUpdateCheck = z.infer<typeof daemonUpdateCheckSchema>;
