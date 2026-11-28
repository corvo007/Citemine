/** `citemine telemetry`: show, enable or disable anonymous usage statistics and crash reports. */

import type { Command } from "commander";
import { ensureDaemon, daemonFetch } from "@/Lib/Server/DaemonClient";
import { telemetryStatusSchema, type TelemetryStatus } from "@/Types/Telemetry";
import { out, G, R, Y, D, X } from "@/CLI/Output";

function describe(status: TelemetryStatus): string {
  const lines = [
    `Anonymous usage statistics and crash reports: ${status.active ? `${G}on${X}` : `${R}off${X}`}`,
    `  your choice: ${status.enabled ? "enabled" : "disabled"}`,
  ];
  if (status.disabledByEnv != null) lines.push(`  ${Y}turned off by ${status.disabledByEnv}${X}`);
  if (!status.configured)
    lines.push(`  ${D}this build carries no telemetry keys (built from source), so it sends nothing${X}`);
  else if (!status.noticeShown) lines.push(`  ${D}nothing is sent until the first-run notice has been shown${X}`);
  lines.push(`  ${D}what is sent: https://github.com/corvo007/Citemine#telemetry${X}`);
  return lines.join("\n");
}

async function run(body?: { action: "set"; enabled: boolean }): Promise<void> {
  await ensureDaemon();
  const status = telemetryStatusSchema.parse(await daemonFetch("/api/telemetry", body != null ? { body } : undefined));
  out(describe(status));
}

export function registerTelemetryCommands(program: Command): void {
  const telemetry = program
    .command("telemetry")
    .description("Anonymous usage statistics and crash reports (status | enable | disable)");
  telemetry
    .command("status", { isDefault: true })
    .description("Show whether anything is sent and why")
    .action(() => run());
  telemetry
    .command("enable")
    .description("Send anonymous usage statistics and crash reports")
    .action(() => run({ action: "set", enabled: true }));
  telemetry
    .command("disable")
    .description("Stop sending; nothing queued is sent")
    .action(() => run({ action: "set", enabled: false }));
}
