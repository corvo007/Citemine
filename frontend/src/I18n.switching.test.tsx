import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Layout } from "@/Layout";
import { DrPage } from "@/Pages/DrPage";
import { api, ApiError } from "@/Lib/Api/Client";
import { i18n, LANG_STORAGE_KEY, setLanguage } from "@/Lib/I18n";
import { messageText } from "@/Lib/I18n/Message";
import { reconnectQuery } from "@/Lib/Sse/Stream";
import { initialDrRunState, useDrStore } from "@/Stores/DrStore";
import { useLibraryStore } from "@/Stores/LibraryStore";
import { useSettingsStore } from "@/Stores/SettingsStore";

vi.mock("@/Lib/Sse/Stream", () => ({
  reconnectQuery: vi.fn(async () => { throw new ApiError(0, null); }),
  streamQuery: vi.fn(),
}));

beforeEach(async () => {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  await i18n.changeLanguage("zh");
  useDrStore.setState(initialDrRunState);
  useLibraryStore.setState({ libraries: [], loading: false, error: null });
  useSettingsStore.setState({ settings: null, loading: false, error: null });
  vi.spyOn(api, "listLibraries").mockRejectedValue(new ApiError(0, null));
  vi.spyOn(api, "getSettings").mockRejectedValue(new ApiError(0, null));
  vi.spyOn(api, "listQueries").mockRejectedValue(new ApiError(0, null));
  vi.spyOn(api, "listQueryGroups").mockRejectedValue(new ApiError(0, null));
  vi.spyOn(api, "getQuery").mockRejectedValue(new ApiError(0, null));
  vi.spyOn(api, "listFollowUps").mockRejectedValue(new ApiError(0, null));
  vi.spyOn(api, "telemetryStatus").mockRejectedValue(new ApiError(0, null));
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.removeItem(LANG_STORAGE_KEY);
  await i18n.changeLanguage("zh");
});

it("switches the existing API banner and DR connection failure together without restarting the stream", async () => {
  render(
    <MemoryRouter initialEntries={["/dr/disconnected"]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/dr/:id" element={<DrPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByText("无法获取本次运行的最新状态");
  expect(screen.getAllByText("CiteMine 后端无响应，进程可能已退出。")).toHaveLength(2);
  expect(screen.getByRole("button", { name: /时间线/ })).toBeInTheDocument();
  const calls = vi.mocked(reconnectQuery).mock.calls.length;

  fireEvent.click(screen.getByTitle("切换语言"));
  await screen.findByText("Unable to load the latest state for this run");
  expect(screen.getAllByText("The CiteMine backend is not responding; its process may have exited.")).toHaveLength(2);
  expect(screen.queryByText("CiteMine 后端无响应，进程可能已退出。")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Timeline/ })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Research notes" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Reconnect" })).toBeInTheDocument();
  expect(document.documentElement.lang).toBe("en");
  expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe("en");
  expect(reconnectQuery).toHaveBeenCalledTimes(calls);
});

it("keeps a pending API failure translatable when it completes after the language switch", async () => {
  const failure = new ApiError(0, null);
  let rejectRequest: ((reason: Error) => void) | undefined;
  vi.mocked(api.listLibraries).mockReturnValue(new Promise((_resolve, reject) => { rejectRequest = reject; }));
  const pending = useLibraryStore.getState().load();
  setLanguage("en");
  rejectRequest?.(failure);
  await pending;
  expect(messageText(useLibraryStore.getState().error ?? "")).toBe("The CiteMine backend is not responding; its process may have exited.");
});
