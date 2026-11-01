import { DaemonError } from "@/Lib/DaemonClient";

/** What every MCP tool returns: one text block, flagged when the call failed. */
export type McpResult = { content: [{ type: "text"; text: string }]; isError?: boolean };

export function ok(text: string): McpResult {
  return { content: [{ type: "text" as const, text }] };
}

export function fail(err: unknown): McpResult {
  if (err instanceof DaemonError) {
    let msg = err.body;
    try {
      msg = (JSON.parse(err.body) as { message?: string }).message ?? err.body;
    } catch {
      /* use raw body */
    }
    return { content: [{ type: "text" as const, text: `Error (${err.status}): ${msg}` }], isError: true };
  }
  return {
    content: [{ type: "text" as const, text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
    isError: true,
  };
}
