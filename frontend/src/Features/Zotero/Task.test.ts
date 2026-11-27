import { describe, expect, it } from "vitest";
import { messageText } from "@/Lib/I18n/Message";
import { setLanguage } from "@/Lib/I18n";
import { orderCollections } from "./Collections";
import {
  initialZoteroTaskState,
  lostZoteroTask,
  reduceZoteroTaskEvent,
  summarizeZoteroResult,
  type ZoteroTaskState,
} from "./Task";

const apply = (state: ZoteroTaskState, ...events: Array<{ type: string; data: unknown }>) =>
  events.reduce(reduceZoteroTaskEvent, state);

describe("Zotero task reducer", () => {
  it("learns a followed-again task's action from its first status line, then reads its counts", () => {
    const resumed: ZoteroTaskState = {
      ...initialZoteroTaskState,
      taskId: "zotero-sync-1",
      running: true,
      resumed: true,
    };
    const state = apply(
      resumed,
      { type: "status", data: { step: "sync", taskId: "zotero-sync-1", replay: true } },
      {
        type: "progress",
        data: { level: "stage", code: "zotero_changes", metrics: { total: 2, pending: 1, updating: 1 } },
      },
      {
        type: "zotero_result",
        data: { imported: 1, updated: 1, alreadyPresent: 0, noPdf: 0, failed: 0, total: 2, otherTypes: 0 },
      },
      { type: "done", data: {} },
    );
    expect(state).toMatchObject({ action: "sync", running: false, done: true, resumed: false, failed: false });
    expect(state.stage).toMatchObject({ code: "zotero_changes" });
    expect(state.papers).toEqual([]);
    expect(state.result).toEqual({
      action: "sync",
      counts: { imported: 1, updated: 1, alreadyPresent: 0, noPdf: 0, failed: 0, total: 2, otherTypes: 0 },
    });
  });

  it("reports a result it cannot read, and a task error, as failures with their reason", () => {
    const started: ZoteroTaskState = { ...initialZoteroTaskState, action: "import", running: true };
    const bad = apply(started, { type: "zotero_result", data: { imported: "two" } });
    expect(bad.failed).toBe(true);
    expect(bad.result).toBeNull();
    const errored = apply(
      started,
      {
        type: "error",
        data: { message: "No answer from Zotero at http://localhost:23119: Failed to connect to the server." },
      },
      { type: "done", data: {} },
    );
    expect(errored).toMatchObject({
      failed: true,
      done: true,
      error: "No answer from Zotero at http://localhost:23119: Failed to connect to the server.",
    });
    expect(lostZoteroTask(started, "gone")).toMatchObject({ running: false, done: true, failed: true, error: "gone" });
  });

  it("keeps one line per paper, its latest event, however many papers and events there are", () => {
    const paper = (workId: string, code: string) => ({
      type: "progress",
      data: { level: "paper", workId, code, paperTitle: `Paper ${workId}` },
    });
    const events = Array.from({ length: 40 }, (_, i) => [
      paper(`w${i}`, "pdf_ocr"),
      paper(`w${i}`, "step_waiting"),
    ]).flat();
    const state = apply(
      { ...initialZoteroTaskState, action: "import", running: true },
      { type: "progress", data: { level: "stage", code: "zotero_items", metrics: { total: 40, pending: 40 } } },
      ...events,
      paper("w0", "ingested"),
    );
    expect(state.papers).toHaveLength(40);
    expect(state.papers.at(-1)).toMatchObject({ key: "w0", title: "Paper w0", event: { code: "ingested" } });
    expect(state.papers[0]).toMatchObject({ key: "w1", event: { code: "step_waiting" } });
    expect(state.stage).toMatchObject({ code: "zotero_items" });
  });

  it("gives an untitled paper its own line instead of taking it for the task's stage line", () => {
    const state = apply(
      { ...initialZoteroTaskState, action: "export", running: true },
      { type: "progress", data: { level: "stage", code: "zotero_items", metrics: { total: 2, pending: 2 } } },
      { type: "progress", data: { level: "paper", workId: "w1", code: "zotero_exported" } },
      { type: "progress", data: { level: "paper", workId: "w2", code: "zotero_exported", paperTitle: "Named" } },
    );
    expect(state.papers).toEqual([
      { key: "w1", title: null, event: expect.objectContaining({ code: "zotero_exported" }) },
      { key: "w2", title: "Named", event: expect.objectContaining({ code: "zotero_exported" }) },
    ]);
    expect(state.stage).toMatchObject({ code: "zotero_items" });
  });
});

describe("Zotero result summary", () => {
  it("lists what an import did, the skipped kinds apart, and notes items of other types", () => {
    setLanguage("zh");
    const summary = summarizeZoteroResult({
      action: "import",
      counts: { imported: 2, alreadyPresent: 1, noPdf: 3, failed: 0, total: 6, otherTypes: 1 },
    });
    expect(summary.counts.map((item) => messageText(item.text))).toEqual([
      "导入 2 篇",
      "已存在 1 篇",
      "无 PDF 跳过 3 篇",
      "失败 0 篇",
    ]);
    expect(summary.counts.map((item) => item.tone)).toEqual(["ok", "neutral", "warn", "neutral"]);
    expect(summary.notes.map(messageText)).toEqual(["另有 1 条非论文条目（专利、网页、笔记等）未导入。"]);
  });

  it("says when a sync found nothing, and what an export created, matched and left metadata-only", () => {
    setLanguage("en");
    const sync = summarizeZoteroResult({
      action: "sync",
      counts: { imported: 0, updated: 0, alreadyPresent: 0, noPdf: 0, failed: 0, total: 0, otherTypes: 0 },
    });
    expect(sync.notes.map(messageText)).toEqual(["Nothing changed since the last sync."]);
    // Stopped before it read the changes: the same zero counts say nothing about Zotero
    const stopped = summarizeZoteroResult(
      {
        action: "sync",
        counts: { imported: 0, updated: 0, alreadyPresent: 0, noPdf: 0, failed: 0, total: 0, otherTypes: 0 },
      },
      true,
    );
    expect(stopped.notes).toEqual([]);
    const exported = summarizeZoteroResult({
      action: "export",
      counts: { exported: 1, matched: 2, metadataOnly: 1, skipped: 1, failed: 1, total: 5 },
    });
    expect(exported.counts.map((item) => messageText(item.text))).toEqual([
      "1 item(s) created",
      "2 linked to existing items",
      "1 written before",
      "1 failed",
    ]);
    expect(exported.notes.map(messageText)).toEqual(["1 item(s) have no local PDF; wrote metadata and link only."]);
    setLanguage("zh");
  });
});

describe("Zotero collection tree", () => {
  it("orders by name under each parent and keeps orphans and parent loops at the top level", () => {
    const ordered = orderCollections([
      { key: "C2", name: "Beta", parentKey: false, itemCount: 1 },
      { key: "C1", name: "Alpha", parentKey: false, itemCount: 2 },
      { key: "C3", name: "Alpha child", parentKey: "C1", itemCount: 3 },
      { key: "C4", name: "Orphan", parentKey: "GONE", itemCount: 0 },
      { key: "L1", name: "Loop one", parentKey: "L2", itemCount: 0 },
      { key: "L2", name: "Loop two", parentKey: "L1", itemCount: 0 },
    ]);
    expect(ordered.map((c) => [c.name, c.depth])).toEqual([
      ["Alpha", 0],
      ["Alpha child", 1],
      ["Beta", 0],
      ["Orphan", 0],
      ["Loop one", 0],
      ["Loop two", 1],
    ]);
  });
});
