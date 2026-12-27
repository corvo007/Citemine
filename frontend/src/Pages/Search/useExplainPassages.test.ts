import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EvidenceEvent } from "@/Stores/QueryStore";
import { streamExplainPassages } from "@/Lib/Sse/Stream";
import { useExplainPassages } from "./useExplainPassages";

vi.mock("@/Lib/Sse/Stream", () => ({
  streamExplainPassages: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
});

function passage(rank: number, readByAnswer: boolean | null, explained: boolean): EvidenceEvent {
  return {
    contextId: `ctx-${rank}`,
    rank,
    paperId: null,
    summary: `Summary ${rank}`,
    score: 1,
    rrfScore: 1,
    rerankScore: null,
    strategy: "local",
    sourceText: `Source ${rank}`,
    objectType: "chunk",
    pageNum: null,
    docTitle: `Paper ${rank}`,
    docAuthors: [],
    docYear: null,
    docJournal: null,
    docDoi: null,
    docQuartile: null,
    sectionKind: null,
    sourceQuality: null,
    citationCount: null,
    fullTextAvailable: true,
    pdfUrl: null,
    fulltextSource: null,
    externalUrl: null,
    media: [],
    readByAnswer,
    rationale: explained
      ? {
          aspects: [],
          relevance: "direct",
          explanation: "Relevant",
          quote: null,
          quoteHeader: null,
          evidenceTags: [],
        }
      : undefined,
  };
}

describe("useExplainPassages", () => {
  it("requests scope 'missing' only when Stage 1 passages lack rationale, and ignores unread tail and follow-ups", async () => {
    vi.mocked(streamExplainPassages).mockResolvedValue(undefined);
    const applyEvent = vi.fn();

    // All read passages explained; only unread tail (rank 2) and follow-up (rank 3) lack rationale.
    const onlyTailAndFollowUp = [passage(1, true, true), passage(2, false, false), passage(3, null, false)];
    const { result, rerender } = renderHook(({ items }) => useExplainPassages("q-1", items, 2, applyEvent), {
      initialProps: { items: onlyTailAndFollowUp },
    });

    await act(async () => {
      result.current.triggerMissing();
    });
    expect(streamExplainPassages).not.toHaveBeenCalled();

    // Unread trigger still fires for the collapsed unread tail.
    await act(async () => {
      result.current.triggerUnread();
    });
    expect(streamExplainPassages).toHaveBeenCalledTimes(1);
    expect(streamExplainPassages).toHaveBeenCalledWith("q-1", "unread", expect.any(Object));

    // When a read passage lacks rationale, triggerMissing requests scope 'missing'.
    vi.mocked(streamExplainPassages).mockClear();
    rerender({ items: [passage(1, true, false), passage(2, false, false), passage(3, null, false)] });
    await act(async () => {
      result.current.triggerMissing();
    });
    expect(streamExplainPassages).toHaveBeenCalledTimes(1);
    expect(streamExplainPassages).toHaveBeenCalledWith("q-1", "missing", expect.any(Object));
  });
});
