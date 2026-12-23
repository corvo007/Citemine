/**
 * Split transport for pino: routes diagnostic logs to stderr (pino-pretty)
 * and skips output-flagged messages (those go directly to stdout via out()).
 *
 * Used with pino.multistream() — runs in the main thread (no worker thread
 * issues with tsx or Electron asar).
 */

import type { DestinationStream } from "pino";
import PinoPretty from "pino-pretty";

export interface SplitTransportOptions {
  /** pino-pretty options override */
  prettyOptions?: PinoPretty.PrettyOptions;
}

/**
 * Create a writable stream that:
 * - Skips messages carrying the reserved `citemineOut` marker (already written to stdout by out())
 * - Pipes everything else through pino-pretty to stderr
 */
export function createSplitStream(opts: SplitTransportOptions = {}): DestinationStream {
  const pretty = PinoPretty({
    destination: 2, // stderr
    // Colours only for a terminal: a file or pipe (the daemon's stderr log, redirected CLI output) keeps plain text.
    colorize: process.stderr.isTTY === true,
    translateTime: "SYS:HH:MM:ss.l",
    ignore: "pid,hostname,citemineOut,module,queryId,libraryId,requestId,taskId,method,path,status,durationMs,mode,err",
    messageFormat: (log: Record<string, unknown>, messageKey: string) => {
      const parts: string[] = [];

      // Module prefix: [DB], [Retrieval], [DR], etc.
      if (log["module"] != null) parts.push(`[${log["module"] as string}]`);

      // Query context: shortened queryId for tracing concurrent queries
      const qid = (log["queryId"] ?? log["taskId"]) as string | undefined;
      if (qid != null && qid !== "") {
        // Show last 6 chars: "q-1775127129671-arhp0m" → "arhp0m"
        const short = qid.length > 6 ? qid.slice(-6) : qid;
        parts.push(`q:${short}`);
      }

      // The actual message
      parts.push(log[messageKey] as string);

      return parts.join(" ");
    },
    ...opts.prettyOptions,
  });

  // Wrap: filter out output-flagged messages before they reach pino-pretty
  const stream: DestinationStream = {
    write(chunk: string) {
      // pino writes JSON lines; the reserved key cannot appear inside ordinary message text
      if (chunk.includes('"citemineOut":true')) return;
      return pretty.write(chunk);
    },
  };

  return stream;
}
