import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DrPage } from "@/pages/DrPage";
import { initialDrRunState, useDrStore } from "@/stores/drStore";

type ReconnectHandlers = { onEvent: (event: { type: string; data: unknown }) => void };
const reconnectQueryMock =
  vi.fn<(queryId: string, afterSeq: number | undefined, handlers: ReconnectHandlers) => Promise<void>>();

vi.mock("@/lib/demo", () => ({
  isDemoMode: () => false,
}));

vi.mock("@/lib/sse/stream", () => ({
  reconnectQuery: (...args: Parameters<typeof reconnectQueryMock>) => reconnectQueryMock(...args),
  streamQuery: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  api: {
    cancelQuery: vi.fn(),
    getQuery: vi.fn().mockResolvedValue({ question: "restored question", searchMode: "deep_research", status: "done" }),
    respondToDr: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
});

describe("DR route replay", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    reconnectQueryMock.mockReset();
    useDrStore.setState(initialDrRunState);
  });

  it("hydrates a historical run once without resetting after replayed seq changes", async () => {
    reconnectQueryMock.mockImplementation(async (_queryId, afterSeq, handlers) => {
      if (afterSeq == null) {
        handlers.onEvent({ type: "answer_delta", data: { text: "restored report", replay: true } });
        handlers.onEvent({ type: "dr_progress", data: { seq: 1, phase: "writing", replay: true } });
      }
      handlers.onEvent({ type: "done", data: {} });
    });

    render(
      <MemoryRouter initialEntries={["/dr/q-history"]}>
        <Routes>
          <Route path="/dr/:id" element={<DrPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(useDrStore.getState().report).toBe("restored report");
    });
    expect(reconnectQueryMock).toHaveBeenCalledTimes(1);
    expect(reconnectQueryMock.mock.calls[0]?.[1]).toBeUndefined();
  });

  it("opens the base DR route as a fresh draft instead of showing a previous timeline", async () => {
    useDrStore.setState({
      timeline: [{ seq: 1, type: "dr_agent_text", data: { seq: 1, text: "stale DR event should disappear" } }],
      agents: {},
      report: "stale report",
      stats: null,
      pendingInteractionId: null,
      pendingInteraction: null,
      lastSeq: 1,
      done: true,
      error: null,
    });

    render(
      <MemoryRouter initialEntries={["/dr"]}>
        <Routes>
          <Route path="/dr" element={<DrPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(useDrStore.getState().timeline).toHaveLength(0);
    });
    expect(screen.queryByText("stale DR event should disappear")).not.toBeInTheDocument();
    expect(screen.getByText("多 Agent 文献综述，带 checkpoint 和可追踪事件流")).toBeInTheDocument();
  });

  it("renders a frozen ClinicalTrials.gov reference card with its live link", async () => {
    reconnectQueryMock.mockImplementation(async (_queryId, _afterSeq, handlers) => {
      handlers.onEvent({
        type: "dr_writing_facts",
        data: {
          seq: 1,
          evidenceChunks: [],
          references: [
            {
              kind: "clinical_trial",
              refNum: 1,
              nctId: "NCT00000001",
              title: "Superseded snapshot",
              url: "https://clinicaltrials.gov/study/NCT00000001",
              snapshot: { primaryOutcomes: [] },
            },
          ],
        },
      });
      handlers.onEvent({
        type: "dr_writing_facts",
        data: {
          seq: 2,
          evidenceChunks: [],
          references: [
            {
              kind: "clinical_trial",
              refNum: 4,
              nctId: "NCT01234567",
              title: "Randomized trial of ExampleDrug",
              phase: "PHASE3",
              status: "COMPLETED",
              hasResults: true,
              accessDate: "2026-07-21",
              url: "https://clinicaltrials.gov/study/NCT01234567",
              snapshot: { primaryOutcomes: [{ measure: "Change in symptom score" }] },
            },
          ],
        },
      });
      handlers.onEvent({ type: "answer", data: { text: "## Report\n\nClinical evidence [4]." } });
      handlers.onEvent({ type: "done", data: {} });
    });

    render(
      <MemoryRouter initialEntries={["/dr/q-trial"]}>
        <Routes>
          <Route path="/dr/:id" element={<DrPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(useDrStore.getState().report).toContain("Clinical evidence"));
    fireEvent.click(screen.getByRole("button", { name: /报告|Report/ }));

    expect(await screen.findByText("Randomized trial of ExampleDrug")).toBeInTheDocument();
    expect(screen.queryByText("Superseded snapshot")).not.toBeInTheDocument();
    expect(screen.getByText("NCT01234567")).toBeInTheDocument();
    expect(screen.getByText("Change in symptom score")).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute("href", "https://clinicaltrials.gov/study/NCT01234567");
  });

  it("renders the latest frozen FDA label and FAERS references with their provenance boundaries", async () => {
    const dailyMedUrl = "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=set-current";
    const faersUrl =
      "https://api.fda.gov/drug/event.json?search=patient.drug.openfda.generic_name.exact%3Asemaglutide&count=patient.reaction.reactionmeddrapt.exact";

    reconnectQueryMock.mockImplementation(async (_queryId, _afterSeq, handlers) => {
      handlers.onEvent({
        type: "dr_writing_facts",
        data: {
          seq: 1,
          evidenceChunks: [],
          references: [
            {
              kind: "fda_label",
              refNum: 1,
              setId: "set-superseded",
              brandNames: ["Superseded label"],
              genericNames: ["old drug"],
              applicationNumbers: [],
              productTypes: ["HUMAN PRESCRIPTION DRUG"],
              effectiveTime: null,
              version: null,
              accessDate: "2026-07-20",
              url: "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=set-superseded",
              snapshot: { sections: {} },
            },
          ],
        },
      });
      handlers.onEvent({
        type: "dr_writing_facts",
        data: {
          seq: 2,
          evidenceChunks: [],
          references: [
            {
              kind: "fda_label",
              refNum: 5,
              setId: "set-current",
              brandNames: ["Ozempic"],
              genericNames: ["semaglutide"],
              applicationNumbers: ["NDA209637"],
              productTypes: ["HUMAN PRESCRIPTION DRUG"],
              effectiveTime: "20260115",
              version: "8",
              accessDate: "2026-07-23",
              url: dailyMedUrl,
              sourceUrl: "https://api.fda.gov/drug/label.json?search=set_id%3Aset-current",
              snapshot: {
                sections: { boxed_warning: ["Risk of thyroid C-cell tumors"] },
              },
            },
            {
              kind: "fda_safety",
              refNum: 6,
              drugName: "semaglutide",
              totalReportCount: 12345,
              seriousReportCount: 2500,
              deathReportCount: 314,
              datasetLastUpdated: "2026-07-01",
              accessDate: "2026-07-23",
              url: faersUrl,
              snapshot: {
                identity: {
                  queryScope: "ingredient",
                  openFdaSearchTerm: "semaglutide",
                },
                query: {
                  searchField: "generic_name",
                  searchTerms: ["SEMAGLUTIDE"],
                  startDate: "2020-01-01",
                  endDate: "2026-06-30",
                },
                totalReportCount: 12345,
                seriousReportCount: 2500,
                deathReportCount: 314,
                topReactions: [
                  { term: "NAUSEA", reportCount: 4000 },
                  { term: "VOMITING", reportCount: 1250 },
                ],
                datasetLastUpdated: "2026-07-01",
                sourceUrls: { reactionCounts: faersUrl },
              },
            },
          ],
        },
      });
      handlers.onEvent({ type: "answer", data: { text: "## Report\n\nFDA evidence [5][6]." } });
      handlers.onEvent({ type: "done", data: {} });
    });

    render(
      <MemoryRouter initialEntries={["/dr/q-fda"]}>
        <Routes>
          <Route path="/dr/:id" element={<DrPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(useDrStore.getState().report).toContain("FDA evidence"));
    fireEvent.click(screen.getByRole("button", { name: /报告|Report/ }));

    expect(await screen.findByText("Ozempic")).toBeInTheDocument();
    expect(screen.queryByText("Superseded label")).not.toBeInTheDocument();
    expect(screen.getByText(/SPL set set-current/)).toBeInTheDocument();
    expect(screen.getByText(/NDA209637/)).toBeInTheDocument();
    expect(screen.getByText(/HUMAN PRESCRIPTION DRUG/)).toBeInTheDocument();
    expect(screen.getByText(/2026-01-15/)).toBeInTheDocument();
    expect(screen.getByText(/黑框警告|Boxed warning/)).toBeInTheDocument();

    expect(screen.getByText(/ingredient/)).toBeInTheDocument();
    expect(screen.getByText(/2020-01-01.*2026-06-30/)).toBeInTheDocument();
    expect(screen.getByText("12,345")).toBeInTheDocument();
    expect(screen.getByText("2,500")).toBeInTheDocument();
    expect(screen.getByText("314")).toBeInTheDocument();
    expect(screen.getByText("NAUSEA: 4,000")).toBeInTheDocument();
    expect(screen.getByText(/spontaneous-report/)).toBeInTheDocument();

    const links = screen.getAllByRole("link");
    expect(links.some((link) => link.getAttribute("href") === dailyMedUrl)).toBe(true);
    expect(links.some((link) => link.getAttribute("href") === faersUrl)).toBe(true);
  });
});
