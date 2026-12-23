/**
 * Entry of the local extraction thread, started by LocalExtractorThread.ts. It owns the docext
 * addon for the process: model loading (CoreML compiles the layout model for ~14 s) and every
 * synchronous MuPDF call and page post-processing run here, off the daemon's event loop.
 * Jobs run side by side as they did on the main thread, interleaving at the addon's async calls.
 * No top-level await: the SEA runs this bundle as CommonJS.
 */

import { parentPort } from "node:worker_threads";
import { extractWithLocalDocling, warmUpLocalExtraction } from "@/Providers/OCR/LocalExtractor";
import { docext } from "@/Lib/Native/Docext";
import { extractLeadingText } from "@/Providers/OCR/LeadingText";
import {
  extractorRequestSchema,
  type ExtractorRequest,
  type ExtractorResponse,
} from "@/Providers/OCR/LocalExtractorProtocol";
import { initWorkerLogger, runWithLogContext } from "@/Lib/Logger";

const port = parentPort;
if (port == null) throw new Error("LocalExtractorWorker runs only as a worker thread");

const send = (response: ExtractorResponse): void => port.postMessage(response);
initWorkerLogger({ write: (line: string) => send({ kind: "log", line }) });

const running = new Map<number, AbortController>();

let systemSent = false;
/** Load the models (once), then tell the main thread once what they run on. */
async function warmUp(): Promise<void> {
  send({ kind: "native_op", op: "ocr:init" });
  await warmUpLocalExtraction();
  if (systemSent) return;
  systemSent = true;
  send({ kind: "system", info: docext().getSystemInfo() });
}

port.on("message", (value: unknown) => {
  const request = extractorRequestSchema.parse(value);
  if (request.kind === "stop") {
    running.get(request.id)?.abort();
    return;
  }
  const controller = new AbortController();
  running.set(request.id, controller);
  runWithLogContext({ extractionJob: request.id }, () => run(request, controller.signal))
    .then(send)
    .catch((err: unknown) => {
      const error = err instanceof Error ? err : new Error(String(err));
      send({ kind: "error", id: request.id, name: error.name, message: error.message, stack: error.stack });
    })
    .finally(() => running.delete(request.id));
});

async function run(
  request: Exclude<ExtractorRequest, { kind: "stop" }>,
  signal: AbortSignal,
): Promise<ExtractorResponse> {
  if (request.kind === "warm") {
    await warmUp();
    return { kind: "ready", id: request.id };
  }
  if (request.kind === "extract") {
    await warmUp();
    const { regions, timings } = await extractWithLocalDocling(request.pdfPath, {
      ...request.options,
      signal,
      onNativeOp: (op, page, totalPages) => send({ kind: "native_op", op, page, totalPages }),
    });
    return { kind: "regions", id: request.id, regions, timings };
  }
  send({ kind: "native_op", op: "ocr:leading_text" });
  return { kind: "text", id: request.id, text: await extractLeadingText(request.pdfPath, request.pageCount) };
}
