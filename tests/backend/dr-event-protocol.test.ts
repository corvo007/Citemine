import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataDir = mkdtempSync(join(tmpdir(), "citemine-dr-events-"));
process.env["CITEMINE_DATA_DIR"] = dataDir;
process.env["LOG_LEVEL"] = "silent";

test.after(async () => {
  try {
    const { sqlite } = await import("../../src/DB/Client.ts");
    sqlite.close();
  } catch {
    // DB module may not have been imported if the test failed very early.
  }
  rmSync(dataDir, { recursive: true, force: true });
});

test("DR emitter annotates live events with seq and derives agent status plus cumulative stats", async () => {
  const { initializeDatabase } = await import("../../src/DB/Seed.ts");
  const { createDrEventEmitter, getDrEvents } = await import(
    "../../src/Services/Query/DeepResearch/DrEventRepository.ts"
  );
  const { insertQuery } = await import("../../src/Services/Query/QueryRepository.ts");
  const { sseEventTypeSchema } = await import("../../src/Types/Query.ts");

  await initializeDatabase();
  insertQuery("query_dr_event_protocol", "Explain event protocol", "deep_research", "default");
  assert.equal(sseEventTypeSchema.parse("dr_agent_status"), "dr_agent_status");

  const liveEvents: Array<{ event: string; data: Record<string, unknown> }> = [];
  const emit = createDrEventEmitter("query_dr_event_protocol", (event, data) => {
    liveEvents.push({ event, data: data as Record<string, unknown> });
  });

  emit("dr_agent_start", { agentId: "agent-1", subQuestion: "Find evidence" });
  emit("dr_agent_tool", { agentId: "agent-1", tool: "search_online", detail: "{}" });
  emit("dr_agent_done", {
    agentId: "agent-1",
    stats: {
      steps: 2,
      toolCalls: 3,
      totalInputTokens: 1000,
      totalOutputTokens: 200,
      cachedInputTokens: 300,
      cacheCreationTokens: 50,
      totalDurationMs: 1200,
      contextWindow: 128000,
      peakUtilization: 0.25,
      estimatedCost: 0.012,
      stepTimings: [],
    },
  });

  assert.deepEqual(
    liveEvents.map((event) => [event.event, event.data.seq]),
    [
      ["dr_agent_start", 1],
      ["dr_agent_status", 2],
      ["dr_agent_tool", 3],
      ["dr_agent_status", 4],
      ["dr_agent_done", 5],
      ["dr_agent_status", 6],
      ["dr_progress", 7],
    ],
  );
  assert.deepEqual(liveEvents[1]?.data, {
    seq: 2,
    agentId: "agent-1",
    status: "running",
    subQuestion: "Find evidence",
  });
  assert.equal(liveEvents[3]?.data.status, "tool");
  assert.equal(liveEvents[3]?.data.tool, "search_online");
  assert.equal((liveEvents[6]?.data.stats as { totalInputTokens: number }).totalInputTokens, 1000);
  assert.equal((liveEvents[6]?.data.stats as { estimatedCost: number }).estimatedCost, 0.012);

  const persisted = getDrEvents("query_dr_event_protocol");
  assert.deepEqual(
    persisted.map((event) => [event.eventType, event.seq]),
    liveEvents.map((event) => [event.event, event.data.seq]),
  );
});

test("query replay streams large DR histories through done", async () => {
  const { initializeDatabase } = await import("../../src/DB/Seed.ts");
  const { insertDrEvent } = await import("../../src/Services/Query/DeepResearch/DrEventRepository.ts");
  const { finalizeQuery, insertQuery, updateQueryAnswer } = await import("../../src/Services/Query/QueryRepository.ts");
  const app = (await import("../../src/App.ts")).default;

  await initializeDatabase();
  insertQuery("query_large_dr_replay", "Replay many DR events", "deep_research", "default");
  updateQueryAnswer("query_large_dr_replay", "final report");
  for (let i = 0; i < 600; i++) {
    insertDrEvent("query_large_dr_replay", "dr_progress", { phase: "event", index: i });
  }
  finalizeQuery("query_large_dr_replay", { status: "done", timings: { total: 1 } });

  const response = await app.request("/api/queries/query_large_dr_replay/stream");
  assert.equal(response.status, 200);

  const events = await collectSseEvents(response);
  assert.equal(events.filter((event) => event === "dr_progress").length, 600);
  assert.equal(events.at(-1), "done");
});

async function collectSseEvents(response: Response): Promise<string[]> {
  assert.ok(response.body);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events: string[] = [];
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const raw = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = raw
        .split("\n")
        .find((line) => line.startsWith("event:"))
        ?.slice("event:".length)
        .trim();
      if (event != null && event.length > 0) events.push(event);
      boundary = buffer.indexOf("\n\n");
    }
  }

  return events;
}
