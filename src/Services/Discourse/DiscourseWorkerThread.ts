/**
 * src/Services/Discourse/DiscourseWorkerThread.ts — Main-process singleton manager
 * for the dedicated DiscourseWorker thread.
 */

import { Worker } from "node:worker_threads";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { resolveResource } from "@/Lib/Paths";
import { log } from "@/Lib/Logger";
import type { WorkerSpanResult } from "./DiscourseWorker";

function currentDir(): string {
  return import.meta.dirname ?? (import.meta.url ? dirname(fileURLToPath(import.meta.url)) : process.cwd());
}

export interface SentenceInput {
  viewId: string;
  sentenceIdx: number;
  quintile: number;
  charStart: number;
  charEnd: number;
  formattedText: string;
}

interface PendingJob {
  workId: string;
  resolve: (results: WorkerSpanResult[]) => void;
  reject: (err: Error) => void;
}

let instance: DiscourseWorkerThread | null = null;

export class DiscourseWorkerThread {
  private worker: Worker | null = null;
  private isReady = false;
  private isTerminating = false;
  private nextJobId = 1;
  private pendingJobs = new Map<number, PendingJob>();
  private initPromise: Promise<void> | null = null;

  public static getInstance(): DiscourseWorkerThread {
    if (!instance) {
      instance = new DiscourseWorkerThread();
    }
    return instance;
  }

  public async ensureReady(): Promise<void> {
    if (this.isReady && this.worker) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<void>((resolve, reject) => {
      try {
        const modelDir = process.env["CITEMINE_MODELS_DIR"] ?? resolveResource("models");
        const modelPath = join(modelDir, "discourse", "citemine_discourse_turbo_int8.onnx");
        const tokenizerPath = join(modelDir, "discourse", "tokenizer.json");

        this.worker = this.spawnWorker();

        this.worker.on(
          "message",
          (msg: { kind: string; id?: number; error?: string; results?: WorkerSpanResult[] }) => {
            if (msg.kind === "ready") {
              this.isReady = true;
              this.initPromise = null;
              log.info({ module: "Discourse" }, "DiscourseWorker initialized (INT8 on CPU)");
              resolve();
              return;
            }

            if (msg.kind === "results" && msg.id != null) {
              const job = this.pendingJobs.get(msg.id);
              if (job) {
                this.pendingJobs.delete(msg.id);
                job.resolve(msg.results ?? []);
              }
              return;
            }

            if (msg.kind === "error" && msg.id != null) {
              const job = this.pendingJobs.get(msg.id);
              if (job) {
                this.pendingJobs.delete(msg.id);
                job.reject(new Error(msg.error ?? "DiscourseWorker error"));
              }
              return;
            }
          },
        );

        this.worker.on("error", (err) => {
          log.error({ module: "Discourse", err }, "DiscourseWorker crashed");
          this.handleCrash(err);
          reject(err);
        });

        this.worker.on("exit", (code) => {
          if (this.isTerminating) return;
          if (code !== 0) {
            const err = new Error(`DiscourseWorker exited with code ${code}`);
            log.warn({ module: "Discourse" }, err.message);
            this.handleCrash(err);
          }
        });

        this.worker.postMessage({
          kind: "init",
          modelPath,
          tokenizerPath,
        });
      } catch (err) {
        this.initPromise = null;
        reject(err as Error);
      }
    });

    return this.initPromise;
  }

  public async classifySentences(workId: string, sentences: SentenceInput[]): Promise<WorkerSpanResult[]> {
    if (sentences.length === 0) return [];

    await this.ensureReady();

    const id = this.nextJobId++;
    return new Promise<WorkerSpanResult[]>((resolve, reject) => {
      this.pendingJobs.set(id, { workId, resolve, reject });
      this.worker?.postMessage({
        kind: "classify",
        id,
        workId,
        sentences,
      });
    });
  }

  private spawnWorker(): Worker {
    if (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) {
      // SEA single executable
      return new Worker(join(process.cwd(), "DiscourseWorker.js"));
    }
    if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
      return new Worker(join(import.meta.dirname, "DiscourseWorker.js"));
    }
    // Development under tsx
    const require = createRequire(import.meta.url);
    const tsx = JSON.stringify(require.resolve("tsx/esm/api"));
    const entryPath = join(currentDir(), "DiscourseWorker.ts");
    const entry = JSON.stringify(pathToFileURL(entryPath).href);
    return new Worker(`import(${tsx}).then((tsx) => { tsx.register(); return import(${entry}); })`, { eval: true });
  }

  public async terminate(): Promise<void> {
    this.isTerminating = true;
    if (this.worker) {
      await this.worker.terminate();
      this.worker = null;
    }
    this.isReady = false;
    this.isTerminating = false;
    this.initPromise = null;
    for (const job of this.pendingJobs.values()) {
      job.reject(new Error("DiscourseWorkerThread terminated"));
    }
    this.pendingJobs.clear();
  }

  private handleCrash(err: Error): void {
    this.isReady = false;
    this.worker = null;
    this.initPromise = null;
    for (const job of this.pendingJobs.values()) {
      job.reject(err);
    }
    this.pendingJobs.clear();
  }
}
