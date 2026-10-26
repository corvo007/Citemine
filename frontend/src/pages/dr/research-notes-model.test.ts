import { describe, expect, it } from "vitest";
import type { DrAgentNote, DrTimelineEvent } from "@/stores/drStore";
import { buildResearchNotes } from "./research-notes-model";
import { buildTimeline } from "./timeline-model";

function events(rows: Array<[string, Record<string, unknown>]>): DrTimelineEvent[] {
  return rows.map(([type, data], index) => ({ seq: (index + 1) * 10, type, data }));
}

const note = (seq: number, agentId: string, text: string, summary: boolean): DrAgentNote => ({
  seq,
  anchor: seq,
  agentId,
  kind: "text",
  text,
  summary,
});

describe("run-level research notes", () => {
  it("takes each agent's summary-step text, in run order, with the researcher's sub-question", () => {
    const timeline = events([
      ["dr_agent_start", { agentId: "coordinator" }],
      ["dr_agent_done", { agentId: "coordinator", stats: {} }],
      ["dr_agent_start", { agentId: "agent-r1-1", subQuestion: "Why did BSH fail?" }],
      ["dr_agent_done", { agentId: "agent-r1-1", stats: {} }],
      ["dr_agent_start", { agentId: "evaluator" }],
      ["dr_agent_done", { agentId: "evaluator", stats: {} }],
      ["dr_agent_start", { agentId: "writer-section-1" }],
      ["dr_agent_done", { agentId: "writer-section-1", stats: {} }],
      ["dr_agent_start", { agentId: "evaluator" }],
      ["dr_agent_done", { agentId: "evaluator", stats: {} }],
    ]);
    const notes = [
      note(15, "coordinator", "I'll start by scouting.", false),
      note(16, "coordinator", "# 交接摘要", true),
      note(35, "agent-r1-1", "# Handoff: BSH", true),
      note(55, "evaluator", "Recording assessment.", false),
      note(75, "writer-section-1", "HANDOFF_START gaps", true),
      note(95, "evaluator", "  ", true),
    ];

    expect(buildResearchNotes(buildTimeline(timeline, notes))).toEqual([
      { key: "coordinator#0", role: "coordinator", subQuestion: null, round: 1, text: "# 交接摘要" },
      { key: "agent-r1-1#0", role: "researcher", subQuestion: "Why did BSH fail?", round: 1, text: "# Handoff: BSH" },
    ]);
  });
});
