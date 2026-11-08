import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DrPage } from "@/Pages/DrPage";
import { initialDrRunState, useDrStore } from "@/Stores/DrStore";
import type { SseHandlers } from "@/Lib/Sse/Stream";
import type * as ApiClient from "@/Lib/Api/Client";

type ReconnectHandlers = SseHandlers;
const setDrawerMock = vi.fn();
const reconnectQueryMock =
  vi.fn<(queryId: string, afterSeq: number | undefined, handlers: ReconnectHandlers) => Promise<void>>();

vi.mock("@/Lib/Sse/Stream", () => ({
  reconnectQuery: (...args: Parameters<typeof reconnectQueryMock>) => reconnectQueryMock(...args),
  streamQuery: vi.fn(),
}));

vi.mock("@/Lib/Api/Client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  api: {
    cancelQuery: vi.fn(),
    getQuery: vi.fn().mockResolvedValue({ question: "restored question", searchMode: "deep_research", status: "done" }),
    listFollowUps: vi.fn().mockResolvedValue([]),
    respondToDr: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
});

describe("DR route replay", () => {
  it("waits for the complete history and renders the terminal state without past running steps", async () => {
    let handlers: ReconnectHandlers | undefined;
    reconnectQueryMock.mockImplementation((_id, _after, next) => {
      handlers = next;
      return new Promise(() => undefined);
    });
    render(
      <MemoryRouter initialEntries={["/dr/q-history"]}>
        <Routes>
          <Route element={<Outlet context={{ setDrawer: setDrawerMock, dockDrawer: vi.fn() }} />}>
            <Route path="/dr/:id" element={<DrPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(handlers?.onReplay).toBeDefined());
    expect(screen.queryByText("Historical sub-question")).not.toBeInTheDocument();
    act(() =>
      handlers?.onReplay?.([
        { type: "dr_agent_start", data: { seq: 1, agentId: "agent-r1-1", subQuestion: "Historical sub-question" } },
        { type: "dr_agent_done", data: { seq: 2, agentId: "agent-r1-1", stats: {} } },
        { type: "done", data: {} },
      ]),
    );
    expect(await screen.findByText("Historical sub-question")).toBeInTheDocument();
    expect(screen.queryByText(/^(运行中|Running)$/)).not.toBeInTheDocument();
    expect(useDrStore.getState().timeline).toHaveLength(2);
    expect(useDrStore.getState().done).toBe(true);
  });
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    reconnectQueryMock.mockReset();
    setDrawerMock.mockReset();
    useDrStore.setState(initialDrRunState);
  });

  it("hydrates a historical run once without resetting after replayed seq changes", async () => {
    reconnectQueryMock.mockImplementation(async (_queryId, afterSeq, handlers) => {
      if (afterSeq == null) {
        handlers.onEvent({ type: "title", data: { queryId: "q-history", title: "Restored title", replay: true } });
        handlers.onEvent({ type: "answer_delta", data: { text: "restored report", replay: true } });
        handlers.onEvent({ type: "dr_progress", data: { seq: 1, phase: "writing", replay: true } });
      }
      handlers.onEvent({ type: "done", data: {} });
    });

    render(
      <MemoryRouter initialEntries={["/dr/q-history"]}>
        <Routes>
          <Route element={<Outlet context={{ setDrawer: setDrawerMock, dockDrawer: vi.fn() }} />}>
            <Route path="/dr" element={<DrPage />} />
            <Route path="/dr/:id" element={<DrPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(useDrStore.getState().report).toBe("restored report");
    });
    expect(reconnectQueryMock).toHaveBeenCalledTimes(1);
    expect(reconnectQueryMock.mock.calls[0]?.[1]).toBeUndefined();
    // The report is headed by the run's title, with its copy and Word export beside it.
    const heading = await screen.findByRole("heading", { level: 1, name: "Restored title" });
    const header = heading.closest("header");
    expect(header).not.toBeNull();
    expect(within(header as HTMLElement).getByRole("button", { name: /复制报告|Copy report/ })).toBeInTheDocument();
    expect(within(header as HTMLElement).getByRole("button", { name: /导出 Word|Export Word/ })).toBeInTheDocument();
    // A loaded run folds to its title (whole on hover); only opening it shows the whole question,
    // read-only, never an editor. The only box on a finished report is the follow-up one.
    const questionBox = () => screen.queryByRole("textbox", { name: /Deep Research/ });
    const folded = await screen.findByRole("button", { name: /Restored title/ });
    expect(folded).toHaveAttribute("title", "Restored title");
    expect(screen.queryByText("restored question")).not.toBeInTheDocument();
    expect(questionBox()).not.toBeInTheDocument();
    fireEvent.click(folded);
    expect(screen.getByText("restored question")).toBeInTheDocument();
    expect(questionBox()).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /追问|Follow-up/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /收起|Collapse/ })).toHaveAttribute("aria-expanded", "true");
    // "New research" leaves the run: the same component instance now shows an empty draft.
    fireEvent.click(screen.getByRole("button", { name: /新研究|New research/ }));
    await waitFor(() => expect(questionBox()).toHaveValue(""));
    expect(screen.queryByRole("textbox", { name: /追问|Follow-up/ })).not.toBeInTheDocument();
  });

  it("offers to reconnect, not to resume, when only the stream failed", async () => {
    reconnectQueryMock.mockRejectedValueOnce(new Error("连不上 CiteMine 后端，它可能正在重启。"));
    // Reconnecting asks for the run's snapshot, which replaces the page's state in one update.
    reconnectQueryMock.mockImplementationOnce(async (_queryId, _afterSeq, handlers) => {
      handlers.onReplay?.([{ type: "answer_delta", data: { text: "restored report" } }, { type: "done", data: {} }]);
    });

    render(
      <MemoryRouter initialEntries={["/dr/q-history"]}>
        <Routes>
          <Route element={<Outlet context={{ setDrawer: setDrawerMock, dockDrawer: vi.fn() }} />}>
            <Route path="/dr/:id" element={<DrPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("连不上 CiteMine 后端，它可能正在重启。");
    // The run did not fail: no "failed" status and no resume.
    expect(screen.queryByRole("button", { name: /从上次完成的阶段继续|Continue from/ })).not.toBeInTheDocument();
    expect(useDrStore.getState().error).toBeNull();

    fireEvent.click(within(notice).getByRole("button", { name: /重新连接|Reconnect/ }));
    await waitFor(() => expect(useDrStore.getState().report).toBe("restored report"));
    expect(reconnectQueryMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("opens the base DR route as a fresh draft instead of showing a previous timeline", async () => {
    useDrStore.setState({
      timeline: [{ seq: 1, type: "dr_agent_text", data: { seq: 1, text: "stale DR event should disappear" } }],
      report: "stale report",
      pendingInteractionId: null,
      pendingInteraction: null,
      lastSeq: 1,
      done: true,
      error: null,
    });

    render(
      <MemoryRouter initialEntries={["/dr"]}>
        <Routes>
          <Route element={<Outlet context={{ setDrawer: setDrawerMock, dockDrawer: vi.fn() }} />}>
            <Route path="/dr" element={<DrPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(useDrStore.getState().timeline).toHaveLength(0);
    });
    expect(screen.queryByText("stale DR event should disappear")).not.toBeInTheDocument();
    expect(screen.getByText("多 Agent 精读全文、核对试验与监管数据，写成可逐句核查的叙事综述")).toBeInTheDocument();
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
              snapshot: {
                primaryOutcomes: [{ measure: "Change in symptom score", timeFrame: "12 weeks" }],
                conditions: ["Head and Neck Cancer"],
                interventions: ["ExampleDrug"],
                enrollment: 35,
                leadSponsor: "Example Sponsor",
                briefSummary: "A single-arm study of ExampleDrug.",
                outcomeResults: [
                  {
                    type: "PRIMARY",
                    title: "Change in symptom score",
                    unitOfMeasure: "points",
                    paramType: "MEAN",
                    timeFrame: "12 weeks",
                    groups: [
                      { id: "OG000", title: "ExampleDrug" },
                      { id: "OG001", title: "Placebo" },
                    ],
                    series: [
                      {
                        classTitle: null,
                        categoryTitle: null,
                        values: [
                          { groupId: "OG000", value: "-4.2" },
                          { groupId: "OG001", value: "-1.1" },
                        ],
                      },
                    ],
                    analyses: [
                      {
                        groupIds: ["OG000", "OG001"],
                        pValue: "<0.001",
                        statisticalMethod: "ANCOVA",
                        paramType: "Treatment difference",
                        paramValue: "-3.1",
                        ciLower: "-4.0",
                        ciUpper: "-2.2",
                        ciPercent: "95",
                      },
                    ],
                  },
                ],
              },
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
          <Route element={<Outlet context={{ setDrawer: setDrawerMock, dockDrawer: vi.fn() }} />}>
            <Route path="/dr/:id" element={<DrPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(useDrStore.getState().report).toContain("Clinical evidence"));
    fireEvent.click(screen.getByRole("button", { name: /^(报告|Report)$/ }));

    expect(await screen.findByText("Randomized trial of ExampleDrug")).toBeInTheDocument();
    expect(screen.queryByText("Superseded snapshot")).not.toBeInTheDocument();
    expect(screen.getByText("NCT01234567")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "4 NCT01234567" })).toBeInTheDocument();
    expect(screen.getByText("Change in symptom score (12 weeks)")).toBeInTheDocument();
    expect(screen.getByText("Head and Neck Cancer")).toBeInTheDocument();
    expect(screen.getByText("Example Sponsor")).toBeInTheDocument();
    // With a posted result the card shows the per-arm values and statistics instead of the brief summary.
    expect(screen.getByText("-4.2")).toBeInTheDocument();
    expect(screen.getByText("ExampleDrug vs Placebo")).toBeInTheDocument();
    expect(
      screen.getByText(/Treatment difference -3\.1 \(95% CI -4\.0 to -2\.2\), p < 0\.001, ANCOVA/),
    ).toBeInTheDocument();
    expect(screen.queryByText("A single-arm study of ExampleDrug.")).not.toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute("href", "https://clinicaltrials.gov/study/NCT01234567");
  });

  it("keeps numbered citations, lists each reference as its own entry, and opens the source from both", async () => {
    reconnectQueryMock.mockImplementation(async (_queryId, _afterSeq, handlers) => {
      handlers.onEvent({
        type: "dr_writing_facts",
        data: {
          seq: 1,
          evidenceChunks: [],
          references: [
            {
              kind: "paper",
              refNum: 1,
              paperTitle: "Convection enhanced delivery",
              authors: ["Shinji Kawabata"],
              year: 2010,
            },
            { kind: "paper", refNum: 2, paperTitle: "Boron carriers", authors: ["R. Barth", "W. Yang"], year: 2015 },
            { kind: "paper", refNum: 3, paperTitle: "Third", authors: ["A. Wittig"], year: 2008 },
          ],
        },
      });
      handlers.onEvent({
        type: "answer",
        data: {
          text: [
            "## Abstract",
            "",
            "Claim one [1][2], unknown [9].",
            "",
            "## References",
            "",
            '[1] Shinji Kawabata et al. "Convection enhanced delivery." 2010.',
            "",
            // Entries 2 and 3 share a paragraph, as reports assembled before 2026-10-25 did.
            '[2] R. Barth et al. "Boron carriers." 2015.',
            '[3] A. Wittig et al. "Third." 2008.',
          ].join("\n"),
        },
      });
      handlers.onEvent({ type: "done", data: {} });
    });

    render(
      <MemoryRouter initialEntries={["/dr/q-refs"]}>
        <Routes>
          <Route element={<Outlet context={{ setDrawer: setDrawerMock, dockDrawer: vi.fn() }} />}>
            <Route path="/dr/:id" element={<DrPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(useDrStore.getState().report).toContain("Claim one"));
    fireEvent.click(screen.getByRole("button", { name: /^(报告|Report)$/ }));

    const chip = await screen.findByRole("button", { name: "1 Kawabata 2010" });
    // The bare number shows; the brackets are visually hidden and only reach selections and copies.
    expect(chip).toHaveTextContent(/^\[1\]$/);
    expect(chip.querySelectorAll(".sr-only")).toHaveLength(2);
    // The paper's name and title live in the hover card, not a native tooltip.
    expect(chip).not.toHaveAttribute("title");
    expect(screen.getByRole("button", { name: "2 Barth 2015" })).toBeInTheDocument();
    expect(screen.getByText(/unknown \[9\]\./)).toBeInTheDocument();
    const entry = document.getElementById("ref-1");
    expect(entry).not.toBeNull();
    expect(entry).toHaveClass("reference-entry");
    expect(entry?.querySelector("button")).toBeNull();
    expect(document.getElementById("ref-2")).not.toBeNull();
    expect(document.getElementById("ref-3")?.textContent).toBe('[3] A. Wittig et al. "Third." 2008.');

    fireEvent.click(chip);
    expect(setDrawerMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ open: true, title: "Convection enhanced delivery" }),
    );
    const thirdEntry = document.getElementById("ref-3");
    expect(thirdEntry).not.toBeNull();
    if (thirdEntry != null) fireEvent.click(thirdEntry);
    expect(setDrawerMock).toHaveBeenLastCalledWith(expect.objectContaining({ open: true, title: "Third" }));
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
          <Route element={<Outlet context={{ setDrawer: setDrawerMock, dockDrawer: vi.fn() }} />}>
            <Route path="/dr/:id" element={<DrPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(useDrStore.getState().report).toContain("FDA evidence"));
    fireEvent.click(screen.getByRole("button", { name: /^(报告|Report)$/ }));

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
