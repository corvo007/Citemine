import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { daemonFetch } from "@/Lib/Server/DaemonClient";
import { errorKind } from "@/Lib/Telemetry/Telemetry";

/**
 * Each MCP tool call as an `mcp_tool_called` event: the tool, safe non-identifying enum/numeric args,
 * how long it took, whether it failed (error_kind only), and how long its reply was. No raw queries,
 * titles, or free-text error messages leave the machine.
 */

const FLUSH_MS = 10_000;
const MAX_PENDING = 50;

const SAFE_ARG_KEYS = new Set(["mode", "limit", "topK", "source", "format", "direction"]);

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

/** Whitelisted non-identifying scalar arguments (`mode`, `limit`, `topK`, `source`, `format`, `direction`). */
function safeArgumentProperties(args: unknown): Record<string, Scalar> {
  const out: Record<string, Scalar> = {};
  if (args == null || typeof args !== "object") return out;
  for (const [key, value] of Object.entries(args)) {
    if (!SAFE_ARG_KEYS.has(key)) continue;
    const name = `arg_${key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()}`.slice(0, 64);
    if (typeof value === "number" || typeof value === "boolean" || value === null) {
      out[name] = value;
    } else if (typeof value === "string" && value.length <= 32) {
      out[name] = value;
    }
  }
  return out;
}

const mcpResultSchema = z
  .object({
    isError: z.boolean().optional(),
    content: z.array(z.object({ text: z.string().optional() }).passthrough()).optional(),
  })
  .passthrough();

function resultChars(result: unknown): { chars: number; isError: boolean } {
  const parsed = mcpResultSchema.safeParse(result);
  if (!parsed.success) return { chars: 0, isError: false };
  let chars = 0;
  for (const part of parsed.data.content ?? []) {
    if (part.text != null) chars += part.text.length;
  }
  return { chars, isError: parsed.data.isError === true };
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
        const { chars, isError } = resultChars(result);
        queue({
          tool: name,
          outcome: isError ? "error" : "ok",
          duration_ms: Date.now() - started,
          result_chars: chars,
          error_kind: isError ? "tool_error" : null,
          ...safeArgumentProperties(callArgs[0]),
        });
        return result;
      } catch (err) {
        queue({
          tool: name,
          outcome: "error",
          duration_ms: Date.now() - started,
          error_kind: errorKind(err) ?? "tool_error",
          ...safeArgumentProperties(callArgs[0]),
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
