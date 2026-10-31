import { describe, expect, it } from "vitest";
import { messageText } from "@/lib/i18n/message";
import { setLanguage } from "@/lib/i18n";
import { orderCollections } from "./collections";
import {
  initialZoteroTaskState,
  lostZoteroTask,
  reduceZoteroTaskEvent,
  summarizeZoteroResult,
  type ZoteroTaskState,
} from "./task";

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
    expect(state.progress).toHaveLength(1);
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
      { type: "error", data: { message: "Zotero is not running" } },
      { type: "done", data: {} },
    );
    expect(errored).toMatchObject({ failed: true, done: true, error: "Zotero is not running" });
    expect(lostZoteroTask(started, "gone")).toMatchObject({ running: false, done: true, failed: true, error: "gone" });
  });

  it("keeps the latest progress lines only", () => {
    const events = Array.from({ length: 45 }, (_, i) => ({ type: "progress", data: { message: `line ${i}` } }));
    const state = apply({ ...initialZoteroTaskState, action: "import", running: true }, ...events);
    expect(state.progress).toHaveLength(30);
    expect(state.progress.at(-1)).toEqual({ message: "line 44" });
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
    expect(exported.notes.map(messageText)).toEqual(["1 of them have no local PDF: metadata and link only."]);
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
