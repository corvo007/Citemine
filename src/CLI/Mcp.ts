/** `citemine mcp`: inspect, install, print standard JSON, or remove CiteMine's MCP entry in local AI assistants. */

import type { Command } from "commander";
import {
  ALL_MCP_CLIENT_IDS,
  formatStandardMcpJson,
  inspectMcpClients,
  installMcpClient,
  isEphemeralExecutablePath,
  resolveMcpInvocation,
  uninstallMcpClient,
} from "@/Lib/Mcp/Setup";
import { isRunningInContainer } from "@/Lib/Paths";
import { mcpClientIdSchema, type McpClientId, type McpClientInfo } from "@/Types/McpSetup";
import { out, die, G, R, Y, D, X } from "@/CLI/Output";

function parseTargetIds(rawTargets: string[], installedOnlyWhenEmpty: boolean): McpClientId[] {
  if (rawTargets.length === 0) {
    if (!installedOnlyWhenEmpty) return [...ALL_MCP_CLIENT_IDS];
    return inspectMcpClients()
      .filter((client) => client.installed)
      .map((client) => client.id);
  }
  const ids: McpClientId[] = [];
  for (const raw of rawTargets) {
    const parsed = mcpClientIdSchema.safeParse(raw);
    if (!parsed.success) {
      die(`Unknown AI assistant "${raw}". Supported: ${ALL_MCP_CLIENT_IDS.join(", ")}`);
    }
    if (!ids.includes(parsed.data)) ids.push(parsed.data);
  }
  return ids;
}

function formatState(client: McpClientInfo): string {
  switch (client.state) {
    case "configured":
      return `${G}configured${X}`;
    case "outdated":
      return `${Y}outdated${X}`;
    case "conflict":
      return `${Y}conflict${X}`;
    case "invalid_config":
      return `${R}invalid config${X}`;
    case "not_configured":
      return client.installed ? `${D}not configured${X}` : `${D}not detected${X}`;
  }
}

export function registerMcpCommands(program: Command): void {
  const mcp = program
    .command("mcp")
    .description(
      "Run the stdio MCP server (no subcommand) or configure local AI assistants (status | install | uninstall | json)",
    );

  mcp
    .command("status")
    .description("Detect local AI assistants and check CiteMine MCP configuration")
    .action(() => {
      if (isRunningInContainer()) die("One-click MCP setup is not available inside a container.");
      const invocation = resolveMcpInvocation();
      out(`Command: ${invocation.command} ${invocation.args.join(" ")}`);
      if (isEphemeralExecutablePath(invocation.command)) {
        out(
          `${Y}Warning: running from a temporary macOS DMG/AppTranslocation path. Move CiteMine.app to /Applications first.${X}`,
        );
      }
      for (const client of inspectMcpClients()) {
        const badge = client.installed ? "installed" : "not detected";
        out(`  ${client.id.padEnd(15)} ${formatState(client)} ${D}(${badge}: ${client.configPath})${X}`);
        if (client.error != null) out(`    ${R}${client.error}${X}`);
      }
    });

  mcp
    .command("json")
    .description("Print a standard mcpServers JSON snippet for manual configuration")
    .action(() => {
      if (isRunningInContainer()) die("One-click MCP setup is not available inside a container.");
      out(formatStandardMcpJson());
    });

  mcp
    .command("install [clients...]")
    .description(`Write CiteMine MCP config to detected assistants (or specify: ${ALL_MCP_CLIENT_IDS.join(", ")})`)
    .option("-f, --force", "Overwrite conflicting existing `citemine` entries", false)
    .action(async (rawTargets: string[], opts: { force: boolean }) => {
      if (isRunningInContainer()) die("One-click MCP setup is not available inside a container.");
      const invocation = resolveMcpInvocation();
      if (isEphemeralExecutablePath(invocation.command) && !opts.force) {
        die(
          "CiteMine is running from a temporary DMG or App Translocation path. Move CiteMine.app to /Applications before installing MCP (or pass --force).",
        );
      }
      const targets = parseTargetIds(rawTargets, true);
      if (targets.length === 0) {
        out(`No supported AI assistants detected. Pass client names explicitly: ${ALL_MCP_CLIENT_IDS.join(", ")}`);
        return;
      }
      let hasFailure = false;
      for (const id of targets) {
        const outcome = await installMcpClient(id, { force: opts.force });
        if (outcome.ok) {
          const backup = outcome.backupPath != null ? ` ${D}(backup: ${outcome.backupPath})${X}` : "";
          out(`  ${G}${id}${X}: ${outcome.status}${backup}`);
        } else {
          hasFailure = true;
          out(`  ${R}${id}${X}: ${outcome.status} — ${outcome.error ?? "failed"}`);
        }
      }
      if (hasFailure) process.exitCode = 1;
    });

  mcp
    .command("uninstall [clients...]")
    .description("Remove CiteMine MCP config from local AI assistants")
    .option("-f, --force", "Also remove conflicting non-CiteMine `citemine` entries", false)
    .action(async (rawTargets: string[], opts: { force: boolean }) => {
      if (isRunningInContainer()) die("One-click MCP setup is not available inside a container.");
      const targets = parseTargetIds(rawTargets, false);
      let hasFailure = false;
      for (const id of targets) {
        const outcome = await uninstallMcpClient(id, { force: opts.force });
        if (outcome.ok) {
          if (outcome.status === "unchanged" && rawTargets.length === 0) continue;
          const backup = outcome.backupPath != null ? ` ${D}(backup: ${outcome.backupPath})${X}` : "";
          out(`  ${G}${id}${X}: ${outcome.status}${backup}`);
        } else {
          hasFailure = true;
          out(`  ${R}${id}${X}: ${outcome.status} — ${outcome.error ?? "failed"}`);
        }
      }
      if (hasFailure) process.exitCode = 1;
    });
}
