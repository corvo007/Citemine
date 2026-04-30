/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Pool of PDF rendering workers.
 * Pre-renders pages ahead of ONNX inference to keep the GPU/CPU fed.
 */

import { Worker } from "node:worker_threads";
import { join } from "node:path";
import { log } from "@/Lib/Logger";

interface TextLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  font?: { name: string; family: string; size: number; weight: string; style: string };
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
  workerIndex: number;
}

const WORKER_SCRIPT = join(import.meta.dirname ?? __dirname, "PdfRenderWorker.ts");

export class PdfRenderPool {
  private workers: Worker[] = [];
  private pending = new Map<number, PendingRequest>();
  private nextId = 0;
  private roundRobin = 0;

  constructor(numWorkers = 2) {
    for (let i = 0; i < numWorkers; i++) {
      this.workers.push(this.spawnWorker(i));
    }
  }

  private spawnWorker(index: number): Worker {
    const worker = new Worker(WORKER_SCRIPT, { execArgv: ["--import", "tsx"] });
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
      log.error({ module: "PdfRenderPool" }, `Worker ${index} crashed: ${err.message}`);
      this.rejectPendingAndRespawn(index, `Worker ${index} crashed: ${err.message}`);
    });
    worker.on("exit", (code) => {
      if (code !== 0 && code !== null) {
        log.error({ module: "PdfRenderPool" }, `Worker ${index} exited with code ${code}`);
        this.rejectPendingAndRespawn(index, `Worker ${index} exited with code ${code}`);
      }
    });
    return worker;
  }

  private rejectPendingAndRespawn(index: number, reason: string): void {
    for (const [id, req] of this.pending) {
      if (req.workerIndex !== index) continue;
      req.reject(new Error(reason));
      this.pending.delete(id);
    }
    try {
      this.workers[index] = this.spawnWorker(index);
      log.info({ module: "PdfRenderPool" }, `Worker ${index} respawned`);
    } catch (respawnErr) {
      log.error({ module: "PdfRenderPool" }, `Failed to respawn worker ${index}: ${(respawnErr as Error).message}`);
    }
  }

  /** Render a page asynchronously. Distributes work across workers. */
  renderPage(pdfPath: string, pageNum: number): Promise<PageRenderResult> {
    const id = this.nextId++;
    const workerIndex = this.roundRobin % this.workers.length;
    const worker = this.workers[workerIndex]!;
    this.roundRobin++;

    return new Promise<PageRenderResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, workerIndex });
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
  globalPool ??= new PdfRenderPool(numWorkers);
  return globalPool;
}

export async function shutdownRenderPool(): Promise<void> {
  if (globalPool != null) {
    await globalPool.terminate();
    globalPool = null;
  }
}
