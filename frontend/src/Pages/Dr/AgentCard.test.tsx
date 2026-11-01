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
