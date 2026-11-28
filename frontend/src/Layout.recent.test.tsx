import { act, cleanup, fireEvent, render as renderUi, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { VirtuosoMockContext } from "react-virtuoso";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Layout } from "@/Layout";
import { useLibraryStore } from "@/Stores/LibraryStore";
import { useSettingsStore } from "@/Stores/SettingsStore";
import type { LibraryListResponse, RecentQuery, SettingsResponse } from "@/Lib/Api/Types";
import type { TelemetryStatus } from "@/Types/Telemetry";

const apiMock = vi.hoisted(() => ({
  getSettings: vi.fn(),
  listLibraries: vi.fn(),
  listQueries: vi.fn(),
  listQueryGroups: vi.fn(),
  lastDaemonExit: vi.fn(),
  telemetryStatus: vi.fn(),
}));

const TELEMETRY_OFF: TelemetryStatus = {
  enabled: true,
  disabledByEnv: null,
  noticeShown: false,
  configured: false,
  active: false,
  sentry: null,
};

function render(node: ReactNode) {
  return renderUi(<VirtuosoMockContext.Provider value={{ viewportHeight: 5000, itemHeight: 36 }}>{node}</VirtuosoMockContext.Provider>);
}

vi.mock("@/Lib/Api/Client", () => ({
  api: apiMock,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { language: "zh", changeLanguage: vi.fn() },
    t: (key: string) =>
      ({
        "nav.search": "快搜",
        "nav.deepResearch": "Deep Research",
        "nav.papers": "论文库",
        "nav.settings": "设置",
        "nav.recent": "最近",
        "shell.noQueries": "暂无查询",
        "shell.offline": "离线",
        "shell.reindex": "需要重建索引",
      })[key] ?? key,
  }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Layout recent queries", () => {
  beforeEach(() => {
    apiMock.getSettings.mockReset();
    apiMock.listLibraries.mockReset();
    apiMock.listQueries.mockReset();
    apiMock.getSettings.mockResolvedValue(configuredSettings());
    apiMock.listLibraries.mockResolvedValue(librariesResponse());
    apiMock.listQueries.mockResolvedValue([]);
    apiMock.listQueryGroups.mockResolvedValue([]);
    apiMock.lastDaemonExit.mockResolvedValue(null);
    apiMock.telemetryStatus.mockResolvedValue(TELEMETRY_OFF);
    useLibraryStore.setState({ libraries: [], loading: false, error: null });
    useSettingsStore.setState({ settings: null, loading: false, error: null });
  });

  it("loads recent queries across libraries without waiting for an active one", async () => {
    render(
      <MemoryRouter initialEntries={["/search"]}>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="search" element={<div>search content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(apiMock.listQueries).toHaveBeenCalled();
    });
    // The newest page, and one run more to tell whether older ones exist.
    expect(apiMock.listQueries).toHaveBeenCalledWith({ limit: 51, groupId: "ungrouped" }, expect.any(AbortSignal));
  });

  it("lists a named run by its title and an unnamed one by its question", async () => {
    const run = (id: string, question: string, title: string | null): RecentQuery => ({
      id,
      question,
      title,
      groupId: null,
      searchMode: "local",
      libraryId: "lib-a",
      libraryScope: "library",
      status: "done",
      createdAt: null,
      completedAt: null,
      duration: null,
      isRunning: false,
    });
    apiMock.listQueries.mockResolvedValue([
      run("q-named", "司美格鲁肽对肾脏结局的影响有哪些证据？", "司美格鲁肽与肾脏结局证据"),
      run("q-old", "BTK inhibitors in CLL", null),
    ]);
    render(
      <MemoryRouter initialEntries={["/search"]}>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="search" element={<div>search content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const named = (await screen.findByText("司美格鲁肽与肾脏结局证据")).closest("a");
    // Hovering shows the whole title; the question is only in the run's own question bar.
    expect(named).toHaveAttribute("title", "司美格鲁肽与肾脏结局证据");
    expect(screen.getByText("BTK inhibitors in CLL").closest("a")).toHaveAttribute("href", "/search/q-old");
  });

  it("reads the list again on its own until the backend answers and while a run shows as running", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const run = (isRunning: boolean): RecentQuery => ({
      id: "q-dr", question: "DR question", title: null, groupId: null, searchMode: "deep_research", libraryId: "lib-a",
      libraryScope: "all", status: isRunning ? "searching" : "cancelled", createdAt: null, completedAt: null,
      duration: null, isRunning,
    });
    apiMock.listQueries
      .mockRejectedValueOnce(new Error("backend down"))
      .mockResolvedValueOnce([run(true)])
      .mockResolvedValue([run(false)]);
    render(
      <MemoryRouter initialEntries={["/search"]}>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="search" element={<div>search content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("shell.apiTitle")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    // The backend is back: the banner goes, and the run it still reports running is read again.
    await waitFor(() => expect(screen.queryByText("shell.apiTitle")).not.toBeInTheDocument());
    expect(screen.getByLabelText("shell.running")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    await waitFor(() => expect(screen.queryByLabelText("shell.running")).not.toBeInTheDocument());
    expect(apiMock.listQueries).toHaveBeenCalledTimes(3);
  });

  it("loads older runs below the newest page, a page at a time, until none are left", async () => {
    const run = (n: number): RecentQuery => ({
      id: `q-${n}`, question: `Question ${n}`, title: null, groupId: null, searchMode: "local", libraryId: "lib-a",
      libraryScope: "library", status: "done", createdAt: null, completedAt: null, duration: null, isRunning: false,
    });
    const runs = Array.from({ length: 120 }, (_, n) => run(n));
    apiMock.listQueries.mockImplementation(async ({ limit, beforeId }: { limit: number; beforeId?: string }) => {
      const offset = beforeId == null ? 0 : runs.findIndex((row) => row.id === beforeId) + 1;
      return runs.slice(offset, offset + limit);
    });
    render(
      <MemoryRouter initialEntries={["/search"]}>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route path="search" element={<div>search content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText("Question 49");
    expect(screen.queryByText("Question 50")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "history.loadGroup" }));
    await screen.findByText("Question 99");
    expect(apiMock.listQueries).toHaveBeenLastCalledWith({ limit: 51, groupId: "ungrouped", beforeId: "q-49", beforeCreatedAt: "" }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: "history.loadGroup" }));
    await screen.findByText("Question 119");
    // The last page is short: nothing older is left to load.
    expect(screen.queryByRole("button", { name: "history.loadGroup" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /^Question \d+/u })).toHaveLength(120);
  });
});

function librariesResponse(): LibraryListResponse {
  return {
    libraries: [
      {
        id: "default",
        displayName: "Default",
        description: null,
        origin: "user",
        createdAt: null,
        lastAccessedAt: null,
        zoteroSyncVersion: null,
        zoteroServerId: null,
        zoteroCollectionKey: null,
        zoteroSyncedAt: null,
        paperCount: 2,
      },
      {
        id: "lib-a",
        displayName: "Cancer",
        description: null,
        origin: "user",
        createdAt: null,
        lastAccessedAt: null,
        zoteroSyncVersion: null,
        zoteroServerId: null,
        zoteroCollectionKey: null,
        zoteroSyncedAt: null,
        paperCount: 4,
      },
    ],
  };
}

function configuredSettings(): SettingsResponse {
  return {
    llmProviders: [
      {
        id: "prov",
        name: "Provider",
        type: "openai",
        apiHost: "https://llm.example/v1",
        apiKey: "sk-live",
        enabled: true,
        models: [{ id: "model", name: "Model", model: "model", maxTokens: 8192, temperature: 0.2 }],
      },
    ],
    llmRoleAssignments: {
      planner: "model",
      answer: "model",
      judge: "model",
      summarizer: "model",
      deepResearch: {
        coordinator: "model",
        researcher: "model",
        evaluator: "model",
        writer: "model",
      },
    },
    embedding: { provider: "openai", baseUrl: "http://127.0.0.1:8001", apiKey: "", model: "embedding" },
    reranker: { provider: "openai", baseUrl: "http://127.0.0.1:8002", apiKey: "", model: "reranker" },
  } as SettingsResponse;
}
