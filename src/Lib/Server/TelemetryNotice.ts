import { daemonFetch } from "@/Lib/Server/DaemonClient";
import { isTelemetryDebug, telemetryDisabledByEnv } from "@/Lib/Telemetry/Config";
import { telemetryStatusSchema } from "@/Types/Telemetry";

/**
 * The first-run notice for a terminal client, on stderr: the MCP server's stdout is its protocol, and a
 * CLI's stdout may be piped into another program. Printed once per installation (the page shows its own
 * banner). Diagnostic data is on from the first start; the notice tells the user and how to turn it off.
 */
const NOTICE = [
  "This app collects anonymous diagnostic data and error reports to help us keep improving its stability.",
  "Turn off: `citemine telemetry disable`, Settings → About, or DO_NOT_TRACK=1. Details: https://github.com/corvo007/Citemine#telemetry",
  "本应用会收集匿名诊断数据及错误报告，以帮助我们持续改进产品稳定性。关闭：`citemine telemetry disable`、设置 → 关于，或 DO_NOT_TRACK=1。",
].join("\n");

export async function showTelemetryNoticeOnce(): Promise<void> {
  try {
    const status = telemetryStatusSchema.parse(await daemonFetch("/api/telemetry"));
    // DO_NOT_TRACK in this client's own environment counts too: the daemon may have been started without it.
    if (telemetryDisabledByEnv() != null) return;
    if (status.noticeShown || !status.configured || !status.enabled || status.disabledByEnv != null) return;
    process.stderr.write(`${NOTICE}\n`);
    await daemonFetch("/api/telemetry", { body: { action: "acknowledge" } });
  } catch (err) {
    // An older daemon without the endpoint, or one that went away: the next start prints the notice again.
    if (isTelemetryDebug()) {
      process.stderr.write(`[telemetry] notice skipped: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }
}
