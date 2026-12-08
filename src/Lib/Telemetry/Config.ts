/**
 * Where telemetry goes and what turns it off. The Sentry DSN and Mixpanel token are injected only into
 * official release builds (esbuild `define`, from CI secrets), so a copy built from source, `yarn dev` and
 * a self-built Docker image send nothing. Both values are public by design (Sentry: a DSN only accepts
 * events; Mixpanel: the project token "is not a secret"), but keeping them out of the source keeps
 * forks from reporting into this project.
 */

export interface TelemetryKeys {
  sentryDsn: string;
  mixpanelToken: string;
  /** The run collector (collector/, a Cloudflare Worker writing to R2) that receives run files. */
  runCollectorUrl: string;
}

function injected(value: string | undefined): string {
  return value?.trim() ?? "";
}

/**
 * Where this build sends. Empty in debug mode too, which prints what it would send instead: a release
 * build run with CITEMINE_TELEMETRY_DEBUG=1 sends nothing, its page included.
 */
export function telemetryKeys(): TelemetryKeys {
  if (isTelemetryDebug()) return { sentryDsn: "", mixpanelToken: "", runCollectorUrl: "" };
  return {
    sentryDsn: injected(typeof __CITEMINE_SENTRY_DSN__ !== "undefined" ? __CITEMINE_SENTRY_DSN__ : undefined),
    mixpanelToken: injected(
      typeof __CITEMINE_MIXPANEL_TOKEN__ !== "undefined" ? __CITEMINE_MIXPANEL_TOKEN__ : undefined,
    ),
    runCollectorUrl: injected(
      typeof __CITEMINE_RUN_COLLECTOR_URL__ !== "undefined" ? __CITEMINE_RUN_COLLECTOR_URL__ : undefined,
    ),
  };
}

/** `CITEMINE_TELEMETRY_DEBUG=1`: print every event and report to stderr instead of sending it. */
export function isTelemetryDebug(): boolean {
  return process.env["CITEMINE_TELEMETRY_DEBUG"] === "1";
}

/** This build sends somewhere: it carries keys, or debug mode prints what it would send. */
export function isTelemetryConfigured(): boolean {
  const keys = telemetryKeys();
  return (
    isTelemetryDebug() || keys.sentryDsn.length > 0 || keys.mixpanelToken.length > 0 || keys.runCollectorUrl.length > 0
  );
}

function truthy(value: string | undefined): boolean {
  if (value == null) return false;
  const v = value.trim().toLowerCase();
  return v.length > 0 && v !== "0" && v !== "false";
}

/** The variables a person sets to turn telemetry off. DO_NOT_TRACK is the cross-tool convention (donottrack.sh). */
export const TELEMETRY_OPT_OUT_VARIABLES = ["DO_NOT_TRACK", "CITEMINE_TELEMETRY_DISABLED"] as const;

/** The environment variable that turns telemetry off whatever the user chose, or null; CI runs are never a user. */
export function telemetryDisabledByEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  for (const name of [...TELEMETRY_OPT_OUT_VARIABLES, "CI"]) if (truthy(env[name])) return name;
  return null;
}
