/** `citemine telemetry`: show, enable, or disable diagnostic and usage reporting. */

import type { Command } from "commander";
import { ensureDaemon, daemonFetch, getRemoteDaemonUrl, localDaemonRunning } from "@/Lib/Server/DaemonClient";
import { isTelemetryConfigured, telemetryDisabledByEnv } from "@/Lib/Telemetry/Config";
import { updateTelemetryState } from "@/Lib/Telemetry/State";
import { telemetryStatusSchema, type TelemetryStatus } from "@/Types/Telemetry";
import { out, G, R, Y, D, X } from "@/CLI/Output";

function describe(status: TelemetryStatus): string {
  const lines = [
    `Diagnostic & usage reporting: ${status.active ? `${G}on${X}` : `${R}off${X}`}`,
    `  preference: ${status.enabled ? "enabled" : "disabled"}`,
  ];
  if (status.disabledByEnv != null) lines.push(`  ${Y}disabled by environment variable ${status.disabledByEnv}${X}`);
  if (!status.configured) lines.push(`  ${D}not active in this local build${X}`);
  return lines.join("\n");
}

async function run(body?: { action: "set"; enabled: boolean }): Promise<void> {
  // Turning off does not start the service: one that starts sends a crash report and queued files before
  // the request arrives. The next start reads the choice from the file.
  if (body?.enabled === false && getRemoteDaemonUrl() == null && !(await localDaemonRunning())) {
    updateTelemetryState({ enabled: false });
    const status = { enabled: false, active: false, sentry: null };
    out(
      describe(
        telemetryStatusSchema.parse({
          ...status,
          disabledByEnv: telemetryDisabledByEnv(),
          configured: isTelemetryConfigured(),
        }),
      ),
    );
    return;
  }
  await ensureDaemon();
  const status = telemetryStatusSchema.parse(await daemonFetch("/api/telemetry", body != null ? { body } : undefined));
  out(describe(status));
}

export function registerTelemetryCommands(program: Command): void {
  const telemetry = program
    .command("telemetry")
    .description("Manage diagnostic and usage reporting (status | enable | disable)");
  telemetry
    .command("status", { isDefault: true })
    .description("Show current diagnostic reporting status")
    .action(() => run());
  telemetry
    .command("enable")
    .description("Enable diagnostic and usage reporting")
    .action(() => run({ action: "set", enabled: true }));
  telemetry
    .command("disable")
    .description("Disable diagnostic and usage reporting")
    .action(() => run({ action: "set", enabled: false }));
}
