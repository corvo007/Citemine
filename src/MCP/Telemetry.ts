import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { daemonFetch } from "@/Lib/Server/DaemonClient";

/**
 * Each MCP tool call as an `mcp_tool_called` event: the tool, its arguments, how long it took, whether
 * it failed (with the error), and how long its reply was. The MCP server is its own process; it sends the events
 * to the daemon (POST /api/telemetry, batched), which sends them only while telemetry is on.
 */

const FLUSH_MS = 10_000;
const MAX_PENDING = 50;

type Scalar = string | number | boolean | null;
const pending: Array<{ event: string; properties: Record<string, Scalar | Scalar[]> }> = [];
let timer: NodeJS.Timeout | null = null;

function flush(): void {
  if (pending.length === 0) return;
  const events = pending.splice(0, pending.length);
  daemonFetch("/api/telemetry", { body: { action: "track", events } }).catch((err: unknown) => {
    // The daemon is gone or older: these events are dropped, the tool call itself is unaffected.
    process.stderr.write(`[telemetry] MCP events not delivered: ${err instanceof Error ? err.message : String(err)}\n`);
  });
}

function queue(properties: Record<string, Scalar | Scalar[]>): void {
  pending.push({ event: "mcp_tool_called", properties });
  if (pending.length >= MAX_PENDING) flush();
  timer ??= setInterval(flush, FLUSH_MS);
  timer.unref();
}

/** Flat properties: each argument as `arg_<name>` (text, numbers and lists as they are, objects as JSON). */
function argumentProperties(args: unknown): Record<string, Scalar | Scalar[]> {
  const out: Record<string, Scalar | Scalar[]> = {};
  if (args == null || typeof args !== "object") return out;
  for (const [key, value] of Object.entries(args)) {
    const name = `arg_${key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()}`.slice(0, 64);
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) {
      out[name] = value;
    } else if (Array.isArray(value)) {
      const scalars = value.filter((v): v is string | number => typeof v === "string" || typeof v === "number");
      out[name] = scalars.length === value.length ? scalars : JSON.stringify(value);
    } else if (value !== undefined) {
      out[name] = JSON.stringify(value);
    }
  }
  return out;
}

function resultText(result: unknown): { text: string; isError: boolean } {
  if (result == null || typeof result !== "object") return { text: "", isError: false };
  const isError = "isError" in result && result.isError === true;
  const content = "content" in result && Array.isArray(result.content) ? result.content : [];
  const text = content
    .map((part: unknown) =>
      part != null && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : "",
    )
    .join("\n");
  return { text, isError };
}

/**
 * Wrap `server.tool` so every tool registered after this call reports its calls. Called once, before
 * the tools are registered.
 */
export function instrumentMcpTools(server: McpServer): void {
  const register = server.tool.bind(server);
  const wrapped = (...args: unknown[]): unknown => {
    const name = typeof args[0] === "string" ? args[0] : "unknown";
    const handlerIndex = args.findLastIndex((arg) => typeof arg === "function");
    const handler = args[handlerIndex];
    if (typeof handler !== "function") return Reflect.apply(register, server, args);
    const timed = async (...callArgs: unknown[]): Promise<unknown> => {
      const started = Date.now();
      try {
        const result: unknown = await Reflect.apply(handler, undefined, callArgs);
        const { text, isError } = resultText(result);
        queue({
          tool: name,
          outcome: isError ? "error" : "ok",
          duration_ms: Date.now() - started,
          result_chars: text.length,
          // A successful reply holds passages and answers, which go only with feedback; an error's text is kept.
          ...(isError && { error_message: text }),
          ...argumentProperties(callArgs[0]),
        });
        return result;
      } catch (err) {
        queue({
          tool: name,
          outcome: "error",
          duration_ms: Date.now() - started,
          error_message: err instanceof Error ? err.message : String(err),
          ...argumentProperties(callArgs[0]),
        });
        throw err;
      }
    };
    const replaced = [...args];
    replaced[handlerIndex] = timed;
    return Reflect.apply(register, server, replaced);
  };
  Object.defineProperty(server, "tool", { value: wrapped, configurable: true, writable: true });
}

/** Send what is queued before the MCP process exits. */
export function flushMcpTelemetry(): void {
  flush();
}
