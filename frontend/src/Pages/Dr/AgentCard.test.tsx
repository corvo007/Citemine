import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, expect, it } from "vitest";
import { AgentCard } from "./AgentCard";
import type { AgentRun } from "./TimelineModel";

afterEach(cleanup);

it("windows expanded steps using the parent scroller and preserves disclosure state", async () => {
  const run: AgentRun = {
    key: "test-agent#0",
    agentId: "test-agent",
    subQuestion: null,
    sectionTitle: null,
    toolCounts: [],
    done: {},
    failure: null,
    interrupted: false,
    steps: Array.from({ length: 100 }, (_, i) => ({
      key: `step-${i}`,
      kind: "note",
      note: {
        agentId: "test-agent",
        kind: "thinking",
        text: `Full thinking ${i}`,
        summary: false,
        seq: i,
        anchor: i,
      },
    })),
  };
  const page = render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 84 }}>
      <div style={{ overflowY: "auto", height: 600 }}>
        <AgentCard run={run} finished />
      </div>
    </VirtuosoMockContext.Provider>,
  );
  expect(screen.queryAllByTestId("agent-step")).toHaveLength(0);
  const card = screen.getByRole("button", { name: /test-agent/u });
  fireEvent.click(card);
  await waitFor(() => expect(screen.getAllByTestId("agent-step").length).toBeGreaterThan(0));
  expect(screen.getAllByTestId("agent-step").length).toBeLessThan(100);
  expect(screen.queryByText("Full thinking 0")).not.toBeInTheDocument();
  const summary = page.container.querySelector("summary");
  if (summary == null) throw new Error("Missing thinking disclosure");
  fireEvent.click(summary);
  await screen.findByText("Full thinking 0");
  fireEvent.click(card);
  await waitFor(() => expect(screen.queryByText("Full thinking 0")).not.toBeInTheDocument());
  fireEvent.click(card);
  await screen.findByText("Full thinking 0");
});

it("shows a writer's prose and handoff without the fences its parser reads them by", async () => {
  const note = (seq: number, text: string, summary: boolean) => ({
    key: `note-${seq}`,
    kind: "note" as const,
    note: { agentId: "writer-section-1", kind: "text" as const, text, summary, seq, anchor: seq },
  });
  const run: AgentRun = {
    key: "writer-section-1#0",
    agentId: "writer-section-1",
    subQuestion: null,
    sectionTitle: "Intro",
    toolCounts: [],
    done: {},
    failure: null,
    interrupted: false,
    steps: [
      note(1, "SECTION_PROSE_START\n## Intro\n\nThe body.\nSECTION_PROSE_ENDHANDOFF_START", false),
      note(2, "HANDOFF_START\n\nThemes for the next section.\n\nHANDOFF_END", true),
    ],
  };
  render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 84 }}>
      <div style={{ overflowY: "auto", height: 600 }}>
        <AgentCard run={run} finished />
      </div>
    </VirtuosoMockContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /writer-section-1/u }));
  await screen.findByText("The body.");
  expect(screen.getByText("Themes for the next section.")).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/SECTION_PROSE|HANDOFF_(START|END)/u);
});

it("keeps an ingest's count on its line when the embedding line comes after it", async () => {
  const run: AgentRun = {
    key: "agent-r1-1#0",
    agentId: "agent-r1-1",
    subQuestion: "Q1",
    sectionTitle: null,
    toolCounts: [],
    done: {},
    failure: null,
    interrupted: false,
    steps: [
      {
        key: "event-1",
        kind: "tool",
        tool: "ingest_papers",
        callId: "call-1",
        detail: '{"candidateIds":["c1","c2"]}',
        progress: [
          { code: "papers_ingested", message: "Ingested 1/2", metrics: { ingested: 1, total: 2 } },
          { code: "papers_ingested", message: "Ingested 2/2", metrics: { ingested: 2, total: 2 } },
          { code: "embedding_done", message: "Embedding done", metrics: { vectors: 40, batches: 1 } },
        ],
      },
    ],
  };
  render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 84 }}>
      <div style={{ overflowY: "auto", height: 600 }}>
        <AgentCard run={run} finished />
      </div>
    </VirtuosoMockContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /agent-r1-1/u }));
  const step = await screen.findByTestId("agent-step");
  expect(step).toHaveTextContent(/2\/2.*·.*40/u);
});

it("says a researcher failed and shows the provider's error it stopped on", () => {
  const error = "[LLM · relay · m] 403 relay: insufficient_user_quota";
  const run: AgentRun = {
    key: "agent-r1-1#0",
    agentId: "agent-r1-1",
    subQuestion: "Q1",
    sectionTitle: null,
    toolCounts: [],
    done: null,
    failure: error,
    interrupted: false,
    steps: [],
  };
  render(<AgentCard run={run} finished={false} />);
  expect(screen.getByText("失败")).toBeInTheDocument();
  expect(screen.getByText(error)).toBeInTheDocument();
});

it("words the reviewer's fixed plan in the page's language and keeps an agent's own items as written", async () => {
  const plan = (agentId: string, items: Array<{ id: string; description: string }>): AgentRun => ({
    key: `${agentId}#0`,
    agentId,
    subQuestion: null,
    sectionTitle: null,
    toolCounts: [],
    done: {},
    failure: null,
    interrupted: false,
    steps: [{ kind: "todo", key: "event-1", data: { agentId, action: "plan", items } }],
  });
  const reviewer = render(
    <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 84 }}>
      <div style={{ overflowY: "auto", height: 600 }}>
        <AgentCard
          run={plan("reviewer", [
            { id: "D1", description: "D1 Synthesis quality" },
            { id: "D5", description: "D5 Writing quality" },
          ])}
          finished
        />
        <AgentCard
          run={plan("revision", [
            { id: "dispositions", description: "One disposition for each required issue: R1, R2" },
          ])}
          finished
        />
        <AgentCard run={plan("agent-r1-1", [{ id: "S1", description: "Search the trials" }])} finished />
      </div>
    </VirtuosoMockContext.Provider>,
  );
  for (const name of [/reviewer/u, /revision/u, /agent-r1-1/u]) fireEvent.click(screen.getByRole("button", { name }));
  await screen.findByText("D1 综合质量");
  expect(screen.getByText("D5 行文质量")).toBeInTheDocument();
  expect(screen.getByText("逐条处理必改意见：R1, R2")).toBeInTheDocument();
  expect(screen.getByText("Search the trials")).toBeInTheDocument();
  expect(reviewer.container.textContent).not.toMatch(/Synthesis quality|One disposition/u);
});

it("labels the outline agent and a chapter lead in the page's language", () => {
  const run = (agentId: string): AgentRun => ({
    key: `${agentId}#0`,
    agentId,
    subQuestion: null,
    sectionTitle: "Mechanisms",
    toolCounts: [],
    done: {},
    failure: null,
    interrupted: false,
    steps: [],
  });
  render(
    <>
      <AgentCard run={run("writer-outline")} finished />
      <AgentCard run={run("writer-section-2-lead")} finished />
    </>,
  );
  expect(screen.getByText("大纲规划")).toBeInTheDocument();
  expect(screen.getByText("写作 · 第 2 节导语")).toBeInTheDocument();
});

it("says a running agent is waiting for its model service, and why", () => {
  const run: AgentRun = {
    key: "agent-r1-1#0",
    agentId: "agent-r1-1",
    subQuestion: "Q1",
    sectionTitle: null,
    toolCounts: [],
    done: null,
    failure: null,
    interrupted: false,
    steps: [
      {
        kind: "waiting",
        key: "event-3",
        data: { agentId: "agent-r1-1", attempt: 1, attempts: 2, seconds: 60, error: "503 overloaded" },
      },
    ],
  };
  render(<AgentCard run={run} finished={false} />);
  expect(screen.getByText("模型服务暂时不可用，60 秒后重试（第 1/2 次等待）：503 overloaded")).toBeInTheDocument();
});
