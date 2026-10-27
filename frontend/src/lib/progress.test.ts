import { describe, expect, it } from "vitest";
import { i18n } from "@/lib/i18n";
import { formatProgressDetail } from "@/lib/progress";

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
});
