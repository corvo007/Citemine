import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { VirtuosoMockContext } from "react-virtuoso";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DrAgentNote, DrTimelineEvent } from "@/Stores/DrStore";
import { ResearchNotesView } from "./ResearchNotes";

const rendered = vi.hoisted(() => vi.fn());
vi.mock("@/Components/Markdown", () => ({
  Markdown: ({ content }: { content: string }) => {
    rendered(content);
    return <div data-testid="note-markdown">{content}</div>;
  },
}));

afterEach(() => {
  cleanup();
  rendered.mockClear();
});
const dimensions = { viewportHeight: 600, itemHeight: 240 };
const context = { setDrawer: vi.fn() };
type Props = Parameters<typeof ResearchNotesView>[0];

function view(props: Props) {
  return (
    <MemoryRouter>
      <VirtuosoMockContext.Provider value={dimensions}>
        <Routes>
          <Route element={<Outlet context={context} />}>
            <Route path="/" element={<ResearchNotesView {...props} />} />
          </Route>
        </Routes>
      </VirtuosoMockContext.Provider>
    </MemoryRouter>
  );
}

function fixture(count: number): Props {
  const timeline: DrTimelineEvent[] = [];
  const notes: DrAgentNote[] = [];
  for (let index = 0; index < count; index++) {
    const seq = index * 10;
    const agentId = `agent-r1-${index + 1}`;
    timeline.push({ seq: seq + 1, type: "dr_agent_start", data: { agentId, subQuestion: `Question ${index + 1}` } });
    notes.push({
      seq: seq + 2,
      anchor: seq + 2,
      agentId,
      kind: "text",
      summary: true,
      text: `Handoff ${index + 1}: ${"Complete paragraph. ".repeat(80)} End of handoff ${index + 1}.`,
    });
    timeline.push({ seq: seq + 3, type: "dr_agent_done", data: { agentId, stats: {} } });
  }
  return { timeline, notes, finished: false };
}

describe("research notes rendering", () => {
  it("leaves existing Markdown alone when unrelated stream chunks or status events arrive", async () => {
    const props = fixture(2);
    const page = render(view(props));
    await waitFor(() => expect(screen.getAllByTestId("note-markdown")).toHaveLength(2));
    const before = rendered.mock.calls.length;
    const writer: DrAgentNote = {
      seq: null,
      anchor: 14,
      agentId: "writer-section-1",
      kind: "text",
      summary: false,
      text: "Streaming section",
    };
    page.rerender(view({ ...props, notes: [...props.notes, writer] }));
    page.rerender(
      view({
        ...props,
        notes: [...props.notes, { ...writer, text: "Streaming section continues" }],
        timeline: [...props.timeline, { seq: 30, type: "dr_progress", data: { phase: "stats", stats: {} } }],
      }),
    );
    expect(rendered).toHaveBeenCalledTimes(before);
  });

  it("updates only the handoff that changed and keeps its full text", async () => {
    const props = fixture(2);
    const page = render(view(props));
    await waitFor(() => expect(screen.getAllByTestId("note-markdown")).toHaveLength(2));
    const before = rendered.mock.calls.length;
    const updated = props.notes.map((note, index) =>
      index === 0 ? { ...note, text: note.text + " Newly verified finding." } : note,
    );
    page.rerender(view({ ...props, notes: updated }));
    expect(rendered).toHaveBeenCalledTimes(before + 1);
    expect(rendered).toHaveBeenLastCalledWith(updated[0]?.text);
    expect(screen.getByText(/End of handoff 1\. Newly verified finding\./)).toBeInTheDocument();
  });

  it("mounts notes near the viewport while retaining the complete content of each one", async () => {
    const props = fixture(40);
    render(view(props));
    await waitFor(() => expect(screen.getAllByTestId("note-markdown").length).toBeGreaterThan(0));
    expect(screen.getAllByTestId("note-markdown").length).toBeLessThan(props.notes.length);
    expect(screen.queryByRole("heading", { name: "Question 40" })).not.toBeInTheDocument();
    expect(rendered).toHaveBeenCalledWith(props.notes[0]?.text);
  });

  it("renders a collapsed long note's opening and the whole note once opened", async () => {
    const props = fixture(1);
    const opening = `Opening. ${"First paragraph sentence. ".repeat(70)}`;
    const long = `${opening}\n\nSecond paragraph.\n\n\`\`\`\ncode\n\n\`\`\`\n\nLast paragraph.`;
    const note = props.notes[0];
    if (note == null) throw new Error("no note");
    render(view({ ...props, notes: [{ ...note, text: long }] }));
    await waitFor(() => expect(rendered).toHaveBeenLastCalledWith(opening));
    fireEvent.click(screen.getByRole("button", { name: /展开全文|Show all/ }));
    await waitFor(() => expect(rendered).toHaveBeenLastCalledWith(long));
  });

  it("prepares notes beyond the visible viewport without mounting the entire notebook", async () => {
    render(view(fixture(40)));
    // With a 600px viewport and 240px cards, Question 4 is off-screen but should already be ready.
    expect(await screen.findByRole("heading", { name: "Question 4" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Question 40" })).not.toBeInTheDocument();
  });
});
