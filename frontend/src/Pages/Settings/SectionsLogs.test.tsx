import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/Lib/I18n";
import { api } from "@/Lib/Api/Client";
import { buildGitHubIssueUrl } from "@/Features/Backend/Feedback";
import * as download from "@/Features/Export/Download";
import { LogsSection } from "./SectionsLogs";

const ENV = {
  version: "0.5.1",
  build: "abc1234",
  commitHash: "abc1234",
  builtAt: "2026-11-27T00:00:00.000Z",
  runtimeMode: "dev" as const,
  platform: "darwin",
  arch: "arm64",
  osRelease: "24.0.0",
  nodeVersion: "v24.0.0",
};

describe("LogsSection", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("zh");
    vi.spyOn(api, "getDaemonLogs").mockResolvedValue({
      environment: ENV,
      source: "app",
      fileName: "app.2026-11-27.1.log",
      entries: [
        {
          time: "2026-11-27T01:00:00.000Z",
          level: "info",
          module: "Server",
          message: "Daemon listening on 127.0.0.1:3000",
          raw: "raw-info",
        },
        {
          time: "2026-11-27T01:05:00.000Z",
          level: "error",
          module: "OCR",
          message: "Failed to parse PDF at /Users/<user>/paper.pdf",
          raw: "raw-error",
        },
      ],
      totalLines: 2,
      truncated: false,
    });
    vi.spyOn(api, "exportDaemonDiagnostics").mockResolvedValue({
      fileName: "citemine-diagnostics-2026-11-27_10-15-30.txt",
      content: "=== CiteMine Diagnostics Bundle ===\n[ERROR] [OCR] Failed to parse PDF",
      environment: ENV,
      recentErrors: ["[2026-11-27T01:05:00.000Z] [ERROR] [OCR] Failed to parse PDF"],
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("loads and filters logs by keyword and source, honoring initialSource", async () => {
    render(<LogsSection initialSource="exit" onSuccess={vi.fn()} onError={vi.fn()} />);

    await waitFor(() =>
      expect(api.getDaemonLogs).toHaveBeenCalledWith(
        { source: "exit", level: "all", limit: 250 },
        expect.any(AbortSignal),
      ),
    );
    expect(await screen.findByText("Daemon listening on 127.0.0.1:3000")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("按关键词或模块筛选日志…"), { target: { value: "OCR" } });
    expect(screen.queryByText("Daemon listening on 127.0.0.1:3000")).not.toBeInTheDocument();
    expect(screen.getByText("Failed to parse PDF at /Users/<user>/paper.pdf")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "错误输出" }));
    await waitFor(() =>
      expect(api.getDaemonLogs).toHaveBeenCalledWith(
        { source: "stderr", level: "all", limit: 250 },
        expect.any(AbortSignal),
      ),
    );
  });

  it("fetches immediately when live tail is enabled and polls periodically", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<LogsSection onSuccess={vi.fn()} onError={vi.fn()} />);
      await screen.findByText("app.2026-11-27.1.log");
      expect(api.getDaemonLogs).toHaveBeenCalledTimes(1);

      const liveButton = screen.getByRole("button", { name: "实时跟随" });
      fireEvent.click(liveButton);
      expect(liveButton).toHaveAttribute("aria-pressed", "true");
      await waitFor(() => expect(api.getDaemonLogs).toHaveBeenCalledTimes(2));

      await vi.advanceTimersByTimeAsync(2100);
      expect(api.getDaemonLogs).toHaveBeenCalledTimes(3);

      fireEvent.click(liveButton);
      await vi.advanceTimersByTimeAsync(4100);
      expect(api.getDaemonLogs).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("exports diagnostics locally and opens a pre-filled GitHub issue on one-click report", async () => {
    const saveFileSpy = vi.spyOn(download, "saveFile").mockImplementation(() => {});
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const onSuccess = vi.fn();

    render(<LogsSection onSuccess={onSuccess} onError={vi.fn()} />);
    await screen.findByText("app.2026-11-27.1.log");

    fireEvent.click(screen.getByRole("button", { name: "导出日志" }));
    await waitFor(() => expect(saveFileSpy).toHaveBeenCalledTimes(1));
    expect(saveFileSpy.mock.calls[0]?.[1]).toBe("citemine-diagnostics-2026-11-27_10-15-30.txt");
    expect(openSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "导出并反馈到 GitHub" }));
    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1));
    expect(saveFileSpy).toHaveBeenCalledTimes(2);
    const openedUrl = String(openSpy.mock.calls[0]?.[0] ?? "");
    const parsedUrl = new URL(openedUrl);
    const issueBody = parsedUrl.searchParams.get("body") ?? "";
    expect(parsedUrl.origin + parsedUrl.pathname).toBe("https://github.com/corvo007/Citemine/issues/new");
    expect(issueBody).toContain("citemine-diagnostics-2026-11-27_10-15-30.txt");
    expect(issueBody).toContain("0.5.1");
    expect(issueBody).toContain("Failed to parse PDF");
    expect(onSuccess).toHaveBeenCalledWith({
      key: "settings.logsReported",
      values: { file: "citemine-diagnostics-2026-11-27_10-15-30.txt" },
    });
  });

  it("uses a longer fence when error snippets contain triple backticks and caps encoded URL length", () => {
    const url = buildGitHubIssueUrl(
      {
        fileName: "citemine-diagnostics-2026-11-27_10-15-30.txt",
        content: "",
        environment: ENV,
        recentErrors: [
          "```json\n{\"bad\": true}\n```",
          ...Array.from({ length: 40 }, (_, i) => `错误行 ${i}：${"中文报错内容🧪".repeat(20)}`),
        ],
      },
      "zh",
    );
    expect(url.length).toBeLessThanOrEqual(5500);

    const fencedUrl = buildGitHubIssueUrl(
      {
        fileName: "citemine-diagnostics-2026-11-27_10-15-30.txt",
        content: "",
        environment: ENV,
        recentErrors: ["Raw output:\n```json\n{}\n```"],
      },
      "en",
    );
    const body = new URL(fencedUrl).searchParams.get("body") ?? "";
    expect(body).toContain("````text");
    expect(body).toContain("````\n</details>");
  });
});
