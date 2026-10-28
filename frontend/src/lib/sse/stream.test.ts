import type { FetchEventSourceInit } from "@microsoft/fetch-event-source";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reconnectQuery } from "./stream";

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

  it("rejects an invalid snapshot instead of publishing partially restored state", async () => {
    fetchSource.mockImplementation(async (_url, options) => {
      options.onmessage?.({ event: "query_snapshot", data: '{"events":[{"type":"unknown"}]}', id: "" });
    });
    const onReplay = vi.fn();
    await expect(reconnectQuery("q-bad", undefined, { onEvent: vi.fn(), onReplay })).rejects.toThrow();
    expect(onReplay).not.toHaveBeenCalled();
  });
});
