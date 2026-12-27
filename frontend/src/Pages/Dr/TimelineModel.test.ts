import { describe, expect, it } from "vitest";
import type { DrTimelineEvent } from "@/Stores/DrStore";
import { agentRole, buildTimeline, summarizeToolCall, type TimelineBlock } from "./TimelineModel";

function events(rows: Array<[string, Record<string, unknown>]>): DrTimelineEvent[] {
  return rows.map(([type, data], index) => ({ seq: index + 1, type, data }));
}

function outline(blocks: TimelineBlock[]): string[] {
  return blocks.map((block) => {
    if (block.kind === "stage") return `stage:${block.phase}`;
    if (block.kind === "milestone") return `milestone:${block.event.type}`;
    return `agent:${block.run.key}:${block.run.steps.map((step) => step.kind).join(",")}`;
  });
}

describe("DR timeline grouping", () => {
  it("gives each parallel researcher its own card and each evaluator round a new one", () => {
    const ingested = (count: number) => ({
      code: "papers_ingested",
      message: `Ingested ${count}/2`,
      metrics: { ingested: count, total: 2 },
    });
    const timeline = events([
      ["dr_progress", { phase: "researching", round: 1, agents: 2 }],
      ["dr_agent_start", { agentId: "agent-r1-1", subQuestion: "Q1" }],
      ["dr_agent_status", { agentId: "agent-r1-1", status: "running" }],
      ["dr_agent_start", { agentId: "agent-r1-2", subQuestion: "Q2" }],
      ["dr_agent_tool", { agentId: "agent-r1-1", tool: "search_library", detail: '{"query":"a"}' }],
      ["dr_agent_tool", { agentId: "agent-r1-2", tool: "manage_todo", detail: '{"action":"plan"}' }],
      ["dr_todo_update", { agentId: "agent-r1-2", action: "plan", items: [] }],
      [
        "dr_agent_tool",
        { agentId: "agent-r1-1", tool: "ingest_papers", callId: "c-1", detail: '{"candidateIds":["c1","c2"]}' },
      ],
      ["dr_agent_tool", { agentId: "agent-r1-1", tool: "ingest_papers", callId: "c-1", progress: ingested(1) }],
      ["dr_agent_tool", { agentId: "agent-r1-1", tool: "ingest_papers", callId: "c-1", progress: ingested(2) }],
      ["dr_agent_done", { agentId: "agent-r1-1", stats: { steps: 3 } }],
      ["dr_agent_done", { agentId: "agent-r1-2", stats: { steps: 1 } }],
      ["dr_role_handoff", { from: "researcher", to: "evaluator", round: 1 }],
      ["dr_progress", { phase: "evaluating" }],
      ["dr_agent_tool", { agentId: "evaluator", tool: "search_library", detail: '{"query":"b"}' }],
      ["dr_agent_done", { agentId: "evaluator", stats: {} }],
      ["dr_evaluation", { sufficient: false, gaps: [], conflictCount: 2 }],
      ["dr_progress", { phase: "evaluating" }],
      ["dr_agent_tool", { agentId: "evaluator", tool: "search_library", detail: '{"query":"c"}' }],
      ["dr_progress", { phase: "stats", stats: {} }],
    ]);
    const blocks = buildTimeline(timeline, [
      { seq: null, anchor: 5, agentId: "agent-r1-1", kind: "text", text: "Now ingest.", summary: false },
    ]);

    expect(outline(blocks)).toEqual([
      "stage:researching",
      "agent:agent-r1-1#0:tool,note,tool",
      "agent:agent-r1-2#0:todo",
      "stage:evaluating",
      "agent:evaluator#0:tool",
      "milestone:dr_evaluation",
      "stage:evaluating",
      "agent:evaluator#1:tool",
    ]);
    const researcher = blocks[1]?.kind === "agent" ? blocks[1].run : null;
    expect(researcher?.subQuestion).toBe("Q1");
    expect(researcher?.steps[2]).toMatchObject({ tool: "ingest_papers", progress: [ingested(1), ingested(2)] });
    expect(researcher?.toolCounts).toEqual([
      ["search_library", 1],
      ["ingest_papers", 1],
    ]);
    const secondEvaluation = blocks[6];
    expect(secondEvaluation?.kind === "stage" && secondEvaluation.round).toBe(1);
  });

  it("attaches a section draft to its writer and leaves the post-revision copies to the report", () => {
    const timeline = events([
      ["dr_writing_section", { sectionIndex: 0, title: "Intro", status: "writing" }],
      ["dr_agent_tool", { agentId: "writer-section-1", tool: "search_library", detail: '{"query":"x"}' }],
      ["dr_agent_done", { agentId: "writer-section-1", stats: {} }],
      ["dr_writing_section", { sectionIndex: 0, title: "Intro", status: "done", text: "Draft." }],
      ["dr_writing_outline", { sections: [{ title: "Intro" }], final: true }],
      ["dr_writing_section", { sectionIndex: 0, title: "Intro", status: "done", text: "Final.", final: true }],
    ]);
    const blocks = buildTimeline(timeline, []);

    expect(outline(blocks)).toEqual(["agent:writer-section-1#0:tool,draft", "milestone:dr_writing_outline"]);
    expect(blocks[0]?.kind === "agent" && blocks[0].run.sectionTitle).toBe("Intro");
  });

  it("groups chapter lead and concurrent subsections onto separate cards and ignores assembled chapter events", () => {
    const timeline = events([
      [
        "dr_writing_section",
        {
          sectionIndex: 1,
          subIndex: -1,
          agentId: "writer-section-2-lead",
          title: "Mechanisms (Lead)",
          status: "writing",
        },
      ],
      ["dr_agent_tool", { agentId: "writer-section-2-lead", tool: "read_paper", detail: '{"paperId":"p1"}' }],
      ["dr_agent_done", { agentId: "writer-section-2-lead", stats: {} }],
      [
        "dr_writing_section",
        {
          sectionIndex: 1,
          subIndex: -1,
          agentId: "writer-section-2-lead",
          title: "Mechanisms (Lead)",
          status: "done",
          text: "Lead.",
        },
      ],
      [
        "dr_writing_section",
        { sectionIndex: 1, subIndex: 0, agentId: "writer-section-2-1", title: "Pathway A", status: "writing" },
      ],
      [
        "dr_writing_section",
        { sectionIndex: 1, subIndex: 1, agentId: "writer-section-2-2", title: "Pathway B", status: "writing" },
      ],
      ["dr_agent_done", { agentId: "writer-section-2-1", stats: {} }],
      [
        "dr_writing_section",
        {
          sectionIndex: 1,
          subIndex: 0,
          agentId: "writer-section-2-1",
          title: "Pathway A",
          status: "done",
          text: "Sub A.",
        },
      ],
      ["dr_agent_done", { agentId: "writer-section-2-2", stats: {} }],
      [
        "dr_writing_section",
        {
          sectionIndex: 1,
          subIndex: 1,
          agentId: "writer-section-2-2",
          title: "Pathway B",
          status: "done",
          text: "Sub B.",
        },
      ],
      [
        "dr_writing_section",
        { sectionIndex: 1, title: "Mechanisms", status: "done", assembled: true, text: "Assembled." },
      ],
      ["dr_progress", { phase: "writing_boxes" }],
      ["dr_progress", { phase: "writing_boxes_done", insertedCount: 1 }],
    ]);
    const blocks = buildTimeline(timeline, []);

    expect(outline(blocks)).toEqual([
      "agent:writer-section-2-lead#0:tool,draft",
      "agent:writer-section-2-1#0:draft",
      "agent:writer-section-2-2#0:draft",
      "milestone:dr_progress",
    ]);
    // Runs before 12-05 sent the lead's title with " (Lead)"; the card's label says it now.
    expect(blocks[0]?.kind === "agent" && blocks[0].run.sectionTitle).toBe("Mechanisms");
  });

  it("shows the callout and abstract steps while they run, then what they did in their place", () => {
    const phases = (rows: Array<[string, Record<string, unknown>]>) =>
      buildTimeline(events(rows), []).flatMap((block) =>
        block.kind === "milestone" && block.event.type === "dr_progress" ? [block.event.data.phase] : [],
      );

    expect(phases([["dr_progress", { phase: "writing_boxes" }]])).toEqual(["writing_boxes"]);
    expect(
      phases([
        ["dr_progress", { phase: "writing_boxes" }],
        ["dr_progress", { phase: "writing_boxes_done", insertedCount: 3 }],
        ["dr_progress", { phase: "writing_abstract" }],
      ]),
    ).toEqual(["writing_boxes_done", "writing_abstract"]);
    expect(
      phases([
        ["dr_progress", { phase: "writing_abstract" }],
        ["dr_progress", { phase: "writing_abstract_done", text: "A." }],
        ["dr_progress", { phase: "writing_availability_done", text: "B." }],
      ]),
    ).toEqual(["writing_abstract_done", "writing_availability_done"]);
  });

  it("names the outline agent and a chapter lead by role, not by the outline's English task", () => {
    const blocks = buildTimeline(
      events([
        ["dr_agent_start", { agentId: "writer-outline", subQuestion: "Outline planning" }],
        ["dr_agent_start", { agentId: "agent-r1-1", subQuestion: "Q1" }],
      ]),
      [],
    );
    const runs = blocks.flatMap((block) => (block.kind === "agent" ? [block.run] : []));

    expect(runs.map((run) => run.subQuestion)).toEqual([null, "Q1"]);
    expect(agentRole("writer-outline")).toEqual({ role: "outline", ordinal: null });
    expect(agentRole("writer-section-2-lead")).toEqual({ role: "chapterLead", ordinal: "2" });
    expect(agentRole("writer-section-2-1")).toEqual({ role: "writer", ordinal: "2-1" });
  });

  it("ends the runs a stop cut off at the resume, and gives their resumed work new cards", () => {
    const timeline = events([
      ["dr_agent_start", { agentId: "agent-r1-6", subQuestion: "Q6" }],
      ["dr_agent_tool", { agentId: "agent-r1-6", tool: "search_library", detail: '{"query":"a"}' }],
      ["dr_writing_section", { sectionIndex: 2, title: "Safety", status: "writing" }],
      ["dr_agent_tool", { agentId: "writer-section-3", tool: "search_library", detail: '{"query":"b"}' }],
      ["dr_progress", { phase: "resumed", stage: "writing", round: 1 }],
      ["dr_agent_start", { agentId: "agent-r1-6", subQuestion: "Q6" }],
      ["dr_writing_section", { sectionIndex: 2, title: "Safety", status: "writing" }],
      ["dr_agent_tool", { agentId: "writer-section-3", tool: "read_paper", detail: '{"paperId":"p"}' }],
    ]);
    const runs = buildTimeline(timeline, []).flatMap((block) => (block.kind === "agent" ? [block.run] : []));

    expect(runs.map((run) => [run.key, run.interrupted, run.steps.length])).toEqual([
      ["agent-r1-6#0", true, 1],
      ["writer-section-3#0", true, 1],
      ["agent-r1-6#1", false, 0],
      ["writer-section-3#1", false, 1],
    ]);
  });

  it("keeps the error a researcher failed on, which a later resume does not turn into an interruption", () => {
    const error = "[LLM · relay · m] 403 insufficient_user_quota";
    const timeline = events([
      ["dr_agent_start", { agentId: "agent-r1-1", subQuestion: "Q1" }],
      ["dr_agent_tool", { agentId: "agent-r1-1", tool: "search_library", detail: '{"query":"a"}' }],
      ["dr_agent_failed", { agentId: "agent-r1-1", error }],
      ["dr_progress", { phase: "resumed", stage: "research_in_progress", round: 1 }],
      ["dr_agent_start", { agentId: "agent-r1-1", subQuestion: "Q1" }],
    ]);
    const runs = buildTimeline(timeline, []).flatMap((block) => (block.kind === "agent" ? [block.run] : []));

    expect(runs.map((run) => [run.key, run.failure, run.interrupted])).toEqual([
      ["agent-r1-1#0", error, false],
      ["agent-r1-1#1", null, false],
    ]);
  });

  it("keeps a wait for the model service as a step of the agent's card, in order", () => {
    const wait = { agentId: "agent-r1-1", attempt: 1, attempts: 2, seconds: 60, error: "503 overloaded" };
    const timeline = events([
      ["dr_agent_start", { agentId: "agent-r1-1", subQuestion: "Q1" }],
      ["dr_agent_tool", { agentId: "agent-r1-1", tool: "search_library", detail: '{"query":"a"}' }],
      ["dr_agent_waiting", wait],
      ["dr_agent_tool", { agentId: "agent-r1-1", tool: "read_paper", detail: '{"paperIds":["p"]}' }],
    ]);
    const blocks = buildTimeline(timeline, []);

    expect(outline(blocks)).toEqual(["agent:agent-r1-1#0:tool,waiting,tool"]);
    const run = blocks.flatMap((block) => (block.kind === "agent" ? [block.run] : []))[0];
    expect(run?.steps[1]).toMatchObject({ kind: "waiting", data: wait });
  });

  it("marks the split redone from the user's plan changes", () => {
    const revised = (rows: Array<[string, Record<string, unknown>]>) =>
      buildTimeline(events(rows), []).flatMap((block) =>
        block.kind === "milestone" && block.event.type === "dr_decomposed" ? [block.event.data.revisedByUser] : [],
      );

    expect(
      revised([
        ["dr_decomposed", { subQuestions: ["a"], revisedByUser: false }],
        ["dr_ask_user", { header: "Research Plan" }],
        ["dr_decomposed", { subQuestions: ["b"], revisedByUser: true }],
      ]),
    ).toEqual([false, true]);
  });

  it("lists an evaluation's conflicts from the event", () => {
    const conflictsOf = (rows: Array<[string, Record<string, unknown>]>) =>
      buildTimeline(events(rows), []).flatMap((block) =>
        block.kind === "milestone" && block.event.type === "dr_evaluation" ? [block.event.data.conflicts] : [],
      );
    const conflict = { claim: "Dose and tumour boron disagree", papers: ["p1", "p2"] };

    expect(
      conflictsOf([["dr_evaluation", { sufficient: true, gaps: [], conflictCount: 1, conflicts: [conflict] }]]),
    ).toEqual([[conflict]]);
  });

  it("names a call by its queries, the paper it read, or the candidates it ingested", () => {
    expect(summarizeToolCall("search_online", { queries: ["a", "b"], sources: ["pubmed"] })).toEqual({
      kind: "text",
      text: "a · b",
    });
    expect(summarizeToolCall("read_paper", { paperId: "p1", start: 13, end: 16 })).toEqual({
      kind: "text",
      text: "p1 · 13–16",
    });
    expect(summarizeToolCall("ingest_papers", { candidateIds: ["c1", "c2"] })).toEqual({
      kind: "candidates",
      count: 2,
    });
    expect(summarizeToolCall("get_trial_details", { nctId: "NCT01" })).toEqual({ kind: "text", text: "NCT01" });
  });

  it("keeps ingest_papers' coded progress lines for the card to word", () => {
    const line = { code: "papers_ingested", message: "Ingested 1/2", metrics: { ingested: 1, total: 2 } };
    const blocks = buildTimeline(
      events([
        ["dr_agent_start", { agentId: "agent-r1-1", subQuestion: "Q1" }],
        [
          "dr_agent_tool",
          { agentId: "agent-r1-1", tool: "ingest_papers", callId: "c-1", detail: '{"candidateIds":["c1","c2"]}' },
        ],
        ["dr_agent_tool", { agentId: "agent-r1-1", tool: "ingest_papers", callId: "c-1", progress: line }],
      ]),
      [],
    );
    const run = blocks[0]?.kind === "agent" ? blocks[0].run : null;
    expect(run?.steps).toHaveLength(1);
    expect(run?.steps[0]).toMatchObject({ tool: "ingest_papers", progress: [line] });
  });

  it("puts each ingest's progress on its own call inside a batch_execute, not on a new line", () => {
    const progress = (ingested: number, total: number) => ({
      code: "papers_ingested",
      message: `Ingested ${ingested}/${total}`,
      metrics: { ingested, total },
    });
    const agentId = "agent-r1-1";
    const blocks = buildTimeline(
      events([
        ["dr_agent_start", { agentId, subQuestion: "Q1" }],
        ["dr_agent_tool", { agentId, tool: "batch_execute", callId: "call_0", detail: '{"calls":[]}' }],
        ["dr_agent_tool", { agentId, tool: "ingest_papers", callId: "batch-a", detail: '{"candidateIds":["c1"]}' }],
        [
          "dr_agent_tool",
          { agentId, tool: "ingest_papers", callId: "batch-b", detail: '{"candidateIds":["c2","c3"]}' },
        ],
        ["dr_agent_tool", { agentId, tool: "get_references", callId: "batch-c", detail: '{"paperId":"p1"}' }],
        ["dr_agent_tool", { agentId, tool: "ingest_papers", callId: "batch-a", progress: progress(1, 1) }],
        ["dr_agent_tool", { agentId, tool: "ingest_papers", callId: "batch-b", progress: progress(1, 2) }],
      ]),
      [],
    );
    const run = blocks[0]?.kind === "agent" ? blocks[0].run : null;
    expect(
      run?.steps.map((step) => (step.kind === "tool" ? `${step.tool}:${step.progress.length}` : step.kind)),
    ).toEqual(["batch_execute:0", "ingest_papers:1", "ingest_papers:1", "get_references:0"]);
    expect(run?.steps[2]).toMatchObject({ callId: "batch-b", progress: [progress(1, 2)] });
  });
});
