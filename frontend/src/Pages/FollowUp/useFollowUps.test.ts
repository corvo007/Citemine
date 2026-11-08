import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/Lib/Api/Client";
import { streamFollowUp } from "@/Lib/Sse/Stream";
import { useFollowUps } from "./useFollowUps";

vi.mock("@/Lib/Api/Client", () => ({ api: { listFollowUps: vi.fn().mockResolvedValue([]) } }));
vi.mock("@/Lib/Sse/Stream", () => ({
  streamFollowUp: vi.fn().mockResolvedValue(undefined),
  reconnectFollowUp: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("keeps the evidence mapping stable during answer chunks and updates it when evidence arrives", async () => {
  const { result } = renderHook(() => useFollowUps("query"));
  await waitFor(() => expect(api.listFollowUps).toHaveBeenCalledWith("query"));
  await act(async () => {
    result.current.ask("Question", null, []);
  });
  const handlers = vi.mocked(streamFollowUp).mock.calls[0]?.[2];
  if (handlers == null) throw new Error("Missing stream handler");
  const initial = result.current.evidence;
  act(() => handlers.onEvent({ type: "answer_delta", data: { text: "First" } }));
  expect(result.current.evidence).toBe(initial);
  expect(result.current.turns[0]?.answer).toBe("First");
  act(() =>
    handlers.onEvent({
      type: "evidence",
      data: {
        contextId: "ctx-new",
        rank: 1,
        paperId: null,
        summary: "Evidence",
        sourceText: "Full evidence",
        score: 1,
        rrfScore: 1,
        rerankScore: null,
        strategy: "local",
        objectType: "chunk",
        pageNum: null,
        docTitle: "Title",
        docAuthors: [],
        docYear: null,
        docJournal: null,
        docDoi: null,
        sourceQuality: null,
        citationCount: null,
        fullTextAvailable: true,
        pdfUrl: null,
        fulltextSource: null,
        externalUrl: null,
        media: [],
      },
    }),
  );
  const withEvidence = result.current.evidence;
  expect(withEvidence).not.toBe(initial);
  expect(withEvidence[0]?.contextId).toBe("ctx-new");
  act(() => handlers.onEvent({ type: "answer_delta", data: { text: " continues" } }));
  expect(result.current.evidence).toBe(withEvidence);
  expect(result.current.turns[0]?.answer).toBe("First continues");
});
