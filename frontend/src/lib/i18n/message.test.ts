import { afterEach, expect, it } from "vitest";
import { i18n } from "@/lib/i18n";
import { LocalizedError, messageText } from "@/lib/i18n/message";
import { readError } from "@/lib/errors";
import { initialQueryRunState, reduceQueryEvent } from "@/stores/queryStore";
import { initialPaperUploadState, reducePaperUploadEvent } from "@/features/papers/upload";
import { progressDetailMessage, statusDetailMessage } from "@/lib/progress";

afterEach(async () => { await i18n.changeLanguage("zh"); });

it("retranslates nested failures and keeps source error details verbatim", async () => {
  await i18n.changeLanguage("zh");
  const error = readError(new LocalizedError({ key: "errors.unreachable" }));
  const notice = { key: "export.failed", values: { message: error } };
  expect(messageText(notice)).toContain("导出失败：连不上 CiteMine");
  await i18n.changeLanguage("en");
  expect(messageText(notice)).toBe("Export failed: Can't reach the CiteMine backend; it may be restarting.");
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
