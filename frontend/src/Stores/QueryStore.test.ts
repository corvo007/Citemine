import { describe, expect, it } from "vitest";
import { initialQueryRunState, reduceQueryEvent } from "@/Stores/QueryStore";

describe("query reducer", () => {
  it("turns a rejected API key into guidance and keeps the provider's reply as detail", () => {
    const message = "[QuickSearch/planning] [LLM · SiliconFlow] 401 status code (no body)";
    const rejected = reduceQueryEvent(initialQueryRunState, { type: "error", data: { message, code: "AUTH_ERROR" } });
    expect(rejected.error).toEqual({ key: "errors.providerAuth", values: { detail: message } });
    const other = reduceQueryEvent(initialQueryRunState, {
      type: "error",
      data: { message: "boom", code: "PROVIDER_ERROR" },
    });
    expect(other.error).toBe("boom");
  });

  it("tells a backend stop (it restarted mid-run) from the user's cancel", () => {
    const restarted = reduceQueryEvent(initialQueryRunState, {
      type: "status",
      data: { step: "cancelled", detail: "Server restarted", reason: "Server restarted" },
    });
    expect(restarted).toMatchObject({ cancelled: true, done: true, statusStep: "interrupted" });
    expect(restarted.statusDetail).toEqual({ key: "search.interrupted" });
    const byUser = reduceQueryEvent(initialQueryRunState, {
      type: "status",
      data: { step: "cancelled", detail: "", reason: null },
    });
    expect(byUser).toMatchObject({ cancelled: true, statusStep: "cancelled" });
  });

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
    const replay = reduceQueryEvent(
      { ...second, answer: "stale" },
      {
        type: "answer_delta",
        data: { text: "fresh", replay: true },
      },
    );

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
  it("preview evidence is replaced by the reranked set and leftovers drop at the evidence stage", () => {
    const base = {
      summary: "body",
      score: 0.1,
      sourceText: "body",
      docTitle: "A",
      docAuthors: [],
      docYear: 2026,
      fullTextAvailable: true,
      media: [],
    };
    const preview = reduceQueryEvent(
      reduceQueryEvent(initialQueryRunState, {
        type: "evidence",
        data: { ...base, contextId: "ctx-1", rank: 1, preliminary: true },
      }),
      { type: "evidence", data: { ...base, contextId: "ctx-2", rank: 2, preliminary: true } },
    );
    expect(preview.evidence.map((item) => item.preliminary)).toEqual([true, true]);

    const staged = reduceQueryEvent(preview, {
      type: "progress",
      data: { level: "stage", stage: "evidence", status: "start", message: "Building evidence" },
    });
    expect(staged.evidence).toHaveLength(0);

    const final = reduceQueryEvent(
      reduceQueryEvent(preview, { type: "evidence", data: { ...base, contextId: "ctx-2", rank: 1, rerankScore: 0.9 } }),
      { type: "progress", data: { level: "stage", stage: "evidence", status: "start", message: "Building evidence" } },
    );
    expect(final.evidence).toHaveLength(1);
    expect(final.evidence[0]?.contextId).toBe("ctx-2");
    expect(final.evidence[0]?.preliminary).toBe(false);
    expect(final.evidence[0]?.rank).toBe(1);
  });

  it("keeps a list-only run's rationale notice, from the live event and from the replay of a saved run", () => {
    const live = reduceQueryEvent(initialQueryRunState, {
      type: "evidence_rationale_notice",
      data: { code: "evidence_rationale_unavailable", message: "No judge model configured" },
    });
    expect(live.rationaleNotice).toEqual({
      code: "evidence_rationale_unavailable",
      message: "No judge model configured",
    });

    const replay = reduceQueryEvent(initialQueryRunState, {
      type: "evidence_rationale_notice",
      data: {
        code: "evidence_rationale_failed",
        message: "Could not explain 5 of 40 passages",
        count: 5,
        error: "AuthError: invalid key",
        replay: true,
      },
    });
    expect(replay.rationaleNotice).toEqual({
      code: "evidence_rationale_failed",
      message: "Could not explain 5 of 40 passages",
      count: 5,
      error: "AuthError: invalid key",
    });
    // A malformed event leaves what the run already showed.
    expect(
      reduceQueryEvent(replay, { type: "evidence_rationale_notice", data: { code: "other" } }).rationaleNotice,
    ).toBe(replay.rationaleNotice);

    const timedOut = reduceQueryEvent(initialQueryRunState, {
      type: "evidence_rationale_notice",
      data: {
        code: "evidence_rationale_timed_out",
        message: "3 passages read by the answer were not explained before the post-answer time limit",
        count: 3,
      },
    });
    expect(timedOut.rationaleNotice).toEqual({
      code: "evidence_rationale_timed_out",
      message: "3 passages read by the answer were not explained before the post-answer time limit",
      count: 3,
    });
  });
});
