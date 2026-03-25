/**
 * Pool of PDF rendering workers.
 * Pre-renders pages ahead of ONNX inference to keep the GPU/CPU fed.
 */

import { Worker } from "node:worker_threads";
import { join } from "node:path";

interface TextLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageRenderResult {
  pngBuffer: Buffer;
  width: number;
  height: number;
  textLines: TextLine[];
}

interface PendingRequest {
  resolve: (result: PageRenderResult) => void;
  reject: (err: Error) => void;
}

const WORKER_SCRIPT = join(import.meta.dirname ?? __dirname, "PdfRenderWorker.ts");

export class PdfRenderPool {
  private workers: Worker[] = [];
  private pending = new Map<number, PendingRequest>();
  private nextId = 0;
  private roundRobin = 0;

  constructor(numWorkers = 2) {
    for (let i = 0; i < numWorkers; i++) {
      // tsx registers ts-node/esm loader, so Worker can load .ts files
      const worker = new Worker(WORKER_SCRIPT, {
        execArgv: ["--import", "tsx"],
      });
      worker.on(
        "message",
        (msg: {
          id: number;
          pngBuffer?: Buffer;
          width?: number;
          height?: number;
          textLines?: TextLine[];
          error?: string;
        }) => {
          const req = this.pending.get(msg.id);
          if (req == null) return;
          this.pending.delete(msg.id);
          if (msg.error != null) {
            req.reject(new Error(msg.error));
          } else {
            req.resolve({
              pngBuffer: Buffer.from(msg.pngBuffer!),
              width: msg.width!,
              height: msg.height!,
              textLines: msg.textLines ?? [],
            });
          }
        },
      );
      worker.on("error", (err) => {
        // Reject all pending requests for this worker
        console.error(`[PdfRenderPool] Worker error: ${err.message}`);
      });
      this.workers.push(worker);
    }
  }

  /** Render a page asynchronously. Distributes work across workers. */
  renderPage(pdfPath: string, pageNum: number): Promise<PageRenderResult> {
    const id = this.nextId++;
    const worker = this.workers[this.roundRobin % this.workers.length]!;
    this.roundRobin++;

    return new Promise<PageRenderResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, pdfPath, pageNum });
    });
  }

  /** Pre-render multiple pages, returns promises that resolve as each completes. */
  renderPages(pdfPath: string, pageNums: number[]): Promise<PageRenderResult>[] {
    return pageNums.map((p) => this.renderPage(pdfPath, p));
  }

  /** Shut down all workers. */
  async terminate(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.terminate()));
    this.workers = [];
    // Reject remaining pending
    for (const [, req] of this.pending) {
      req.reject(new Error("Pool terminated"));
    }
    this.pending.clear();
  }
}

// ── Global singleton ────────────────────────────────────────

let globalPool: PdfRenderPool | null = null;

export function getRenderPool(numWorkers = 2): PdfRenderPool {
  if (globalPool == null) {
    globalPool = new PdfRenderPool(numWorkers);
  }
  return globalPool;
}

export async function shutdownRenderPool(): Promise<void> {
  if (globalPool != null) {
    await globalPool.terminate();
    globalPool = null;
  }
}
