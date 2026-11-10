import type { FetchEventSourceInit } from "@microsoft/fetch-event-source";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reconnectQuery, streamQuery } from "./Stream";

const fetchSource = vi.hoisted(() => vi.fn<(url: string, options: FetchEventSourceInit) => Promise<void>>());
vi.mock("@microsoft/fetch-event-source", () => ({ fetchEventSource: fetchSource }));
beforeEach(() => {
  fetchSource.mockReset();
});

describe("query history transport", () => {
  it("requests one snapshot, delivers it atomically and keeps subsequent live events separate", async () => {
    const history = [
      { type: "dr_agent_start", data: { seq: 1, agentId: "agent-r1-1" } },
      { type: "done", data: {} },
    ];
    fetchSource.mockImplementation(async (_url, options) => {
      options.onmessage?.({ event: "query_snapshot", data: JSON.stringify({ events: history }), id: "" });
      options.onmessage?.({ event: "dr_progress", data: JSON.stringify({ seq: 2, phase: "stats" }), id: "" });
    });
    const onReplay = vi.fn();
    const onEvent = vi.fn();
    await reconnectQuery("q-history", 10, { onReplay, onEvent });
    expect(fetchSource.mock.calls[0]?.[0]).toContain("after=10&snapshot=1");
    expect(onReplay).toHaveBeenCalledExactlyOnceWith(history);
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: "dr_progress", data: { seq: 2, phase: "stats" } });
  });

  it("keeps the ordinary event stream for consumers without snapshot hydration", async () => {
    fetchSource.mockResolvedValue();
    await reconnectQuery("q-live", undefined, { onEvent: vi.fn() });
    expect(fetchSource.mock.calls[0]?.[0]).toMatch(/\/q-live\/stream$/);
  });

  it("treats EOF without done as a disconnect while allowing terminal snapshots to close", async () => {
    fetchSource.mockImplementation(async (_url, options) => {
      options.onclose?.();
    });
    await expect(reconnectQuery("q-cut", undefined, { onEvent: vi.fn() })).rejects.toMatchObject({ status: 0 });
    fetchSource.mockImplementation(async (_url, options) => {
      options.onmessage?.({ event: "query_snapshot", data: '{"events":[{"type":"done","data":{}}]}', id: "" });
      options.onclose?.();
    });
    await expect(reconnectQuery("q-done", undefined, { onEvent: vi.fn(), onReplay: vi.fn() })).resolves.toBeUndefined();
  });

  it("never lets the transport replay a creating POST after a disconnect or visibility change", async () => {
    fetchSource.mockImplementation(async (_url, options) => {
      expect(options.openWhenHidden).toBe(true);
      options.onerror?.(new TypeError("network lost"));
    });
    await expect(
      streamQuery(
        {
          question: "test",
          searchMode: "deep_research",
          listOnly: false,
          preference: "balanced",
          mentions: [],
          fresh: false,
        },
        {
          onEvent: vi.fn(),
        },
      ),
    ).rejects.toMatchObject({ status: 0 });
    expect(fetchSource).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid snapshot instead of publishing partially restored state", async () => {
    fetchSource.mockImplementation(async (_url, options) => {
      options.onmessage?.({ event: "query_snapshot", data: '{"events":[{"type":"unknown"}]}', id: "" });
    });
    const onReplay = vi.fn();
    await expect(reconnectQuery("q-bad", undefined, { onEvent: vi.fn(), onReplay })).rejects.toThrow();
    expect(onReplay).not.toHaveBeenCalled();
  });
});
