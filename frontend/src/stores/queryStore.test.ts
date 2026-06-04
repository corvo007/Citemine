import { describe, expect, it } from "vitest";
import { initialQueryRunState, reduceQueryEvent } from "@/stores/queryStore";

describe("query reducer", () => {
  it("tracks status queryId and appends answer deltas", () => {
    const withStatus = reduceQueryEvent(initialQueryRunState, {
      type: "status",
      data: { step: "planning", detail: "Planning", queryId: "q1" },
    });
    const withAnswer = reduceQueryEvent(withStatus, { type: "answer_delta", data: { text: "hello" } });

    expect(withAnswer.queryId).toBe("q1");
    expect(withAnswer.statusStep).toBe("planning");
    expect(withAnswer.answer).toBe("hello");
  });

  it("replay answer replaces the buffer and evidence upserts by contextId", () => {
    const first = reduceQueryEvent(initialQueryRunState, {
      type: "evidence",
      data: { contextId: "ctx-1", summary: "old", score: 0.2, docTitle: "A", docAuthors: [], docYear: 2026 },
    });
    const second = reduceQueryEvent(first, {
      type: "evidence",
      data: { contextId: "ctx-1", summary: "new", score: 0.9, docTitle: "A", docAuthors: [], docYear: 2026 },
    });
    const replay = reduceQueryEvent({ ...second, answer: "stale" }, {
      type: "answer_delta",
      data: { text: "fresh", replay: true },
    });

    expect(replay.evidence).toHaveLength(1);
    expect(replay.evidence[0]?.summary).toBe("new");
    expect(replay.answer).toBe("fresh");
  });
});
