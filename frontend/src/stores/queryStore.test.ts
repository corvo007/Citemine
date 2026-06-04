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
      data: {
        contextId: "ctx-1",
        rank: 2,
        summary: "old",
        score: 0.2,
        sourceText: "old source",
        docTitle: "A",
        docAuthors: [],
        docYear: 2026,
        fullTextAvailable: true,
        media: [],
      },
    });
    const second = reduceQueryEvent(first, {
      type: "evidence",
      data: {
        contextId: "ctx-1",
        rank: 1,
        summary: "new",
        score: 0.9,
        sourceText: "new source",
        docTitle: "A",
        docAuthors: [],
        docYear: 2026,
        fullTextAvailable: true,
        media: [],
      },
    });
    const replay = reduceQueryEvent({ ...second, answer: "stale" }, {
      type: "answer_delta",
      data: { text: "fresh", replay: true },
    });

    expect(replay.evidence).toHaveLength(1);
    expect(replay.evidence[0]?.summary).toBe("new");
    expect(replay.evidence[0]?.rank).toBe(1);
    expect(replay.answer).toBe("fresh");
  });

  it("marks cancelled status as terminal without losing the query id", () => {
    const state = reduceQueryEvent(
      { ...initialQueryRunState, queryId: "q-cancel", statusStep: "answering" },
      { type: "status", data: { queryId: "q-cancel", step: "cancelled", detail: "Cancelled by user" } },
    );

    expect(state.queryId).toBe("q-cancel");
    expect(state.statusStep).toBe("cancelled");
    expect(state.done).toBe(true);
  });
});
