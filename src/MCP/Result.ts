import { z } from "zod";
import { DaemonError } from "@/Lib/Server/DaemonClient";
import { StartupError } from "@/Lib/Errors/StartupError";
import { errorText } from "@/Lib/Errors/ErrorContext";

/** What every MCP tool returns: one text block, flagged when the call failed. */
export type McpResult = { content: [{ type: "text"; text: string }]; isError?: boolean };

export function ok(text: string): McpResult {
  return { content: [{ type: "text" as const, text }] };
}

/** The daemon's error body (ApiError.toJSON): the message is `error` (some handlers say `message`);
 *  a validation error lists its issues in details. */
const daemonErrorBodySchema = z.object({
  error: z.string().optional(),
  message: z.string().optional(),
  details: z.object({ issues: z.array(z.object({ path: z.string(), message: z.string() })).optional() }).optional(),
});

/** The message of a daemon error body, with every validation issue; a body that is not JSON is shown as it came. */
function daemonErrorMessage(body: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  const fields = daemonErrorBodySchema.safeParse(parsed);
  if (!fields.success) return body;
  const message = fields.data.error ?? fields.data.message ?? body;
  const issues = fields.data.details?.issues ?? [];
  return issues.length > 1 ? `${message}: ${issues.map((i) => `${i.path} — ${i.message}`).join("; ")}` : message;
}

export function fail(err: unknown): McpResult {
  if (err instanceof StartupError) {
    return { content: [{ type: "text", text: `Error (${err.code}): ${err.message}` }], isError: true };
  }
  if (err instanceof DaemonError) {
    return {
      content: [{ type: "text" as const, text: `Error (${err.status}): ${daemonErrorMessage(err.body)}` }],
      isError: true,
    };
  }
  return {
    content: [{ type: "text" as const, text: `Error: ${errorText(err)}` }],
    isError: true,
  };
}
