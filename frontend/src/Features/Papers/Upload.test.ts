import { describe, expect, it } from "vitest";
import { initialPaperUploadState, lostPaperUpload, reducePaperUploadEvent } from "@/Features/Papers/Upload";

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
      data: { total: 1, ingested: 1, duplicates: 0, failed: 0, results: [{ workId: "paper-1", status: "ingested" }] },
    });
    const done = reducePaperUploadEvent(result, { type: "done", data: {} });

    expect(started.taskId).toBe("upload-1");
    expect(progressed.progress).toHaveLength(1);
    expect(result.result?.ingested).toBe(1);
    expect(done.running).toBe(false);
    expect(done.done).toBe(true);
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
