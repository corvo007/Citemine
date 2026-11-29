import { daemonFetch } from "@/Lib/Server/DaemonClient";
import { isTelemetryDebug, telemetryDisabledByEnv } from "@/Lib/Telemetry/Config";
import { telemetryStatusSchema } from "@/Types/Telemetry";

/**
 * The first-run notice for a terminal client, on stderr: the MCP server's stdout is its protocol, and a
 * CLI's stdout may be piped into another program. Printed once per installation, before anything is
 * sent; the daemon starts sending only once a client has shown it (the page shows its own banner).
 */
const NOTICE = [
  "CiteMine sends usage data and crash reports, including your questions, answers and reports, evidence passages,",
  "paper titles and file names, timings, errors, settings and MCP tool calls; API keys and tokens are never sent.",
  "Turn off: `citemine telemetry disable`, Settings → About, or DO_NOT_TRACK=1. Details: https://github.com/corvo007/Citemine#telemetry",
  "CiteMine 会发送使用数据与崩溃报告，包括检索问题、回答与综述、证据段落、论文标题与文件名、耗时、错误、设置与 MCP 工具调用；API Key、Token 等密钥不会发送。",
  "关闭：`citemine telemetry disable`、设置 → 关于，或 DO_NOT_TRACK=1。",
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
