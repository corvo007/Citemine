import { describe, expect, it } from "vitest";
import { i18n } from "@/Lib/I18n";
import { formatProgressDetail, formatStatusDetail } from "@/Lib/Progress";

describe("formatProgressDetail", () => {
  it("words a coded line in the interface language, with its numbers and its source", async () => {
    await i18n.changeLanguage("zh");
    expect(
      formatProgressDetail({ code: "provider_results", message: "+12 papers", metrics: { count: 12 }, provider: "pubmed" }),
    ).toBe("pubmed: 新增 12 篇");
    expect(formatProgressDetail({ code: "ingest_failed", message: "Ingestion failed", error: "HTTP 403", paperTitle: "T" })).toBe(
      "T: 入库失败：HTTP 403",
    );
    await i18n.changeLanguage("en");
    expect(formatProgressDetail({ code: "reranking", message: "Reranking 80 candidates", metrics: { count: 80 } })).toBe(
      "Reranking 80 candidates",
    );
  });

  it("shows the server's message when the line has no code the client knows (older runs)", async () => {
    await i18n.changeLanguage("zh");
    expect(formatProgressDetail({ message: "Ingestion complete", paperTitle: "T" })).toBe("T: Ingestion complete");
    expect(formatProgressDetail({ code: "something_new", message: "Something new" })).toBe("Something new");
  });

  it("shows an event's error after its words when the wording has no place for it", async () => {
    await i18n.changeLanguage("zh");
    expect(
      formatProgressDetail({ code: "reranker_unavailable", message: "Reranker unavailable", error: "402 余额不足" }),
    ).toBe("重排服务不可用，按检索分数排序（402 余额不足）");
    expect(formatProgressDetail({ code: "embedding_failed", message: "Embedding failed", error: "HTTP 401" })).toBe(
      "向量化失败：HTTP 401",
    );
    await i18n.changeLanguage("en");
    expect(formatProgressDetail({ message: "Reranker failed, quality-only fallback", error: "402 Insufficient" })).toBe(
      "Reranker failed, quality-only fallback (402 Insufficient)",
    );
    expect(formatProgressDetail({ message: "Search failed: timeout", error: "timeout" })).toBe(
      "Search failed: timeout",
    );
  });

  it("words a degradation with its numbers", async () => {
    await i18n.changeLanguage("zh");
    expect(
      formatProgressDetail({
        code: "quality_filter_relaxed",
        message: "Quality filter relaxed: top → high (4 results)",
        metrics: { fromTier: 1, toTier: 2, count: 4 },
        stage: "degradation",
      }),
    ).toBe("质量筛选从第 1 档放宽到第 2 档（4 条）");
    expect(
      formatProgressDetail({ code: "papers_ingested", message: "Ingested 3/10", metrics: { ingested: 3, total: 10 } }),
    ).toBe("已入库 3/10 篇");
  });
});

describe("formatStatusDetail", () => {
  it("words the start and a reconnect from the step, and keeps a cancel's reason, empty or not", async () => {
    await i18n.changeLanguage("zh");
    expect(formatStatusDetail({ step: "init", detail: "Query started" })).toBe("开始检索");
    expect(formatStatusDetail({ step: "reconnected", detail: "Rejoined: done" })).toBe("已重新连接");
    expect(formatStatusDetail({ step: "cancelled", detail: "Server restarted" })).toBe("Server restarted");
    expect(formatStatusDetail({ step: "cancelled", detail: "" })).toBe("");
    expect(formatStatusDetail({ step: "init", followUpId: "f" })).toBe("开始检索");
    expect(formatStatusDetail({ step: "answering" })).toBeNull();
  });
});
