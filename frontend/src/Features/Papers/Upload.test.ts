import { describe, expect, it } from "vitest";
import {
  initialPaperUploadState,
  lostPaperUpload,
  reducePaperUploadEvent,
  summarizeUpload,
} from "@/Features/Papers/Upload";

describe("paper upload reducer", () => {
  it("tracks task id, progress, result, and terminal done", () => {
    const started = reducePaperUploadEvent(initialPaperUploadState, {
      type: "status",
      data: { step: "init", detail: "Upload started", taskId: "upload-1" },
    });
    const progressed = reducePaperUploadEvent(started, {
      type: "progress",
      data: { level: "paper", status: "progress", message: "OCR page 1", workId: "paper-1" },
    });
    const result = reducePaperUploadEvent(progressed, {
      type: "upload_result",
      data: {
        total: 1,
        ingested: 1,
        duplicates: 0,
        failed: 0,
        abstractOnly: 0,
        cancelled: 0,
        results: [{ workId: "paper-1", status: "ingested" }],
      },
    });
    const done = reducePaperUploadEvent(result, { type: "done", data: {} });

    expect(started.taskId).toBe("upload-1");
    expect(progressed.papers).toHaveLength(1);
    expect(result.result?.ingested).toBe(1);
    expect(done.running).toBe(false);
    expect(done.done).toBe(true);
  });

  it("clears initial uploading detail once the server status advances to ingesting", () => {
    const uploading = { ...initialPaperUploadState, running: true, detail: "Uploading 1 PDF(s)" };
    const ingesting = reducePaperUploadEvent(uploading, {
      type: "status",
      data: { step: "ingesting", detail: "Processing 1 PDF(s)", taskId: "upload-1" },
    });
    expect(ingesting.detail).toBeNull();
  });

  it("keeps one line per file, named by the file until the paper has a title", () => {
    const events = [
      { workId: "w1", paperTitle: "a.pdf", code: "pdf_ocr", status: "start" },
      { workId: "w2", paperTitle: "b.pdf", code: "pdf_ocr", status: "start" },
      { workId: "w1", paperTitle: "Boron carriers", code: "ingested", status: "done" },
      { workId: "w2", paperTitle: "b.pdf", code: "pdf_unreadable", status: "failed", error: "PDF has 0 pages" },
    ];
    const state = events.reduce(
      (current, data) => reducePaperUploadEvent(current, { type: "progress", data: { level: "paper", message: "", ...data } }),
      initialPaperUploadState,
    );
    expect(state.papers.map((line) => [line.key, line.title, line.event.code])).toEqual([
      ["w1", "Boron carriers", "ingested"],
      ["w2", "b.pdf", "pdf_unreadable"],
    ]);
  });

  it("counts what an upload did besides ingesting, leaving out outcomes it had none of", () => {
    const counts = { total: 4, ingested: 1, duplicates: 1, failed: 2, abstractOnly: 0, cancelled: 0, results: [] };
    expect(summarizeUpload(counts)).toEqual([
      { text: { key: "papers.countDuplicates", values: { count: 1 } }, tone: "neutral" },
      { text: { key: "papers.countFailed", values: { count: 2 } }, tone: "danger" },
    ]);
  });

  it("stores backend error details", () => {
    const errored = reducePaperUploadEvent(initialPaperUploadState, {
      type: "error",
      data: { detail: "No PDF files uploaded" },
    });

    expect(errored.done).toBe(true);
    expect(errored.error).toBe("No PDF files uploaded");
  });

  it("tells an upload that ended from one whose stream this page lost", () => {
    const running = reducePaperUploadEvent(initialPaperUploadState, {
      type: "status",
      data: { step: "init", taskId: "upload-2" },
    });
    expect(reducePaperUploadEvent(running, { type: "done", data: {} }).lost).toBe(false);
    expect(lostPaperUpload(running, "network error")).toMatchObject({
      taskId: "upload-2",
      done: true,
      failed: true,
      lost: true,
      error: "network error",
    });
  });
});
