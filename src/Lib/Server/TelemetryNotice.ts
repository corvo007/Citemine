import { daemonFetch } from "@/Lib/Server/DaemonClient";
import { isTelemetryDebug, telemetryDisabledByEnv } from "@/Lib/Telemetry/Config";
import { telemetryStatusSchema } from "@/Types/Telemetry";

/**
 * The first-run notice for a terminal client, on stderr: the MCP server's stdout is its protocol, and a
 * CLI's stdout may be piped into another program. Printed once per installation, before anything is
 * sent; the daemon starts sending only once a client has shown it (the page shows its own banner).
 */
const NOTICE = [
  "CiteMine sends anonymous usage statistics and crash reports (features used, durations, provider success rates;",
  "never your questions, papers, file names or keys). Turn off: `citemine telemetry disable`, Settings → About,",
  "or DO_NOT_TRACK=1. Details: https://github.com/corvo007/Citemine#telemetry",
  "CiteMine 会发送匿名使用统计与崩溃报告（不含检索问题、论文、文件名与密钥）。关闭：`citemine telemetry disable`、设置 → 关于，或 DO_NOT_TRACK=1。",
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
    // An older daemon without the endpoint, or one that went away: nothing is sent, and the next start asks again.
    if (isTelemetryDebug()) {
      process.stderr.write(`[telemetry] notice skipped: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }
}
