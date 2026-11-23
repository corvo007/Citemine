import { afterEach, expect, it } from "vitest";
import { i18n } from "@/Lib/I18n";
import { LocalizedError, messageText } from "@/Lib/I18n/Message";
import { readError } from "@/Lib/Errors";
import { initialQueryRunState, reduceQueryEvent } from "@/Stores/QueryStore";
import { initialPaperUploadState, reducePaperUploadEvent } from "@/Features/Papers/Upload";
import { progressDetailMessage, statusDetailMessage } from "@/Lib/Progress";

afterEach(async () => { await i18n.changeLanguage("zh"); });

it("retranslates nested failures and keeps source error details verbatim", async () => {
  await i18n.changeLanguage("zh");
  const error = readError(new LocalizedError({ key: "errors.unreachable" }));
  const notice = { key: "export.failed", values: { message: error } };
  expect(messageText(notice)).toContain("导出失败：CiteMine 后端没有响应");
  await i18n.changeLanguage("en");
  expect(messageText(notice)).toBe("Export failed: The CiteMine backend isn't answering: its process may have stopped.");
  expect(messageText(readError(new Error("Provider diagnostic: HTTP 403")))).toBe("Provider diagnostic: HTTP 403");
});

it("retranslates existing search and upload progress without another event", async () => {
  await i18n.changeLanguage("zh");
  const data = { code: "papers_ingested", message: "Ingested 3/10", metrics: { ingested: 3, total: 10 } };
  const query = reduceQueryEvent(initialQueryRunState, { type: "progress", data });
  const upload = reducePaperUploadEvent(initialPaperUploadState, { type: "progress", data });
  const line = progressDetailMessage({ ...data, provider: "pubmed" });
  const start = statusDetailMessage({ step: "init" }) ?? "";
  expect(messageText(query.statusDetail)).toBe("已入库 3/10 篇");
  await i18n.changeLanguage("en");
  expect(messageText(query.statusDetail)).toBe("Ingested 3/10");
  expect(messageText(upload.detail ?? "")).toBe("Ingested 3/10");
  expect(messageText(line)).toBe("pubmed: Ingested 3/10");
  expect(messageText(start)).toBe("Search started");
});
