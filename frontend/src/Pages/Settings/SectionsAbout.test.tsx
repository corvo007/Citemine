import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/Lib/I18n";
import { api } from "@/Lib/Api/Client";
import * as clipboard from "@/Features/Export/Clipboard";
import * as platform from "@/Lib/Platform";
import type { DaemonAbout, DaemonUpdateCheck } from "@/Types/Daemon";
import { AboutSection } from "./SectionsAbout";

const SAMPLE_ABOUT: DaemonAbout = {
  environment: {
    version: "0.1.0",
    build: "9f8e7d6c5b4a",
    commitHash: "c64270a",
    builtAt: "2026-11-27T01:30:00.000Z",
    runtimeMode: "sea",
    platform: "darwin",
    arch: "arm64",
    osRelease: "24.0.0",
    nodeVersion: "v22.21.1",
  },
  license: "AGPL-3.0-only",
  repositoryUrl: "https://github.com/corvo007/Citemine",
  releasesUrl: "https://github.com/corvo007/Citemine/releases",
  dependencies: [
    { name: "@citemine/docext", version: "0.5.0" },
    { name: "@lancedb/lancedb", version: "0.26.2" },
    { name: "better-sqlite3", version: "12.6.2" },
  ],
  paths: {
    dataDir: "/Users/test/Library/Application Support/citemine",
    databasePath: "/Users/test/Library/Application Support/citemine/app.db",
    logDir: "/Users/test/Library/Application Support/citemine/logs",
    resourcesDir: "/Applications/CiteMine.app/Contents/Resources/citemine/assets",
    execPath: "/Applications/CiteMine.app/Contents/Resources/citemine/citemine",
  },
};

const SAMPLE_DATA_DIR = {
  active: "/Users/test/Library/Application Support/citemine",
  configured: "/Users/test/Library/Application Support/citemine",
  defaultDir: "/Users/test/Library/Application Support/citemine",
  lockedByEnv: false,
  pendingRestart: false,
};

const SAMPLE_UPDATE_UP_TO_DATE: DaemonUpdateCheck = {
  currentVersion: "0.1.0",
  latestVersion: "0.1.0",
  hasUpdate: false,
  releaseUrl: "https://github.com/corvo007/Citemine/releases/tag/v0.1.0",
  releaseNotesUrl: "https://github.com/corvo007/Citemine/releases/tag/v0.1.0",
  publishedAt: "2026-12-10T00:00:00Z",
  deploymentKind: "desktop_or_sea",
  checkedAt: "2026-12-11T00:00:00Z",
  error: null,
};

describe("AboutSection", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("zh");
    vi.spyOn(api, "getDaemonAbout").mockResolvedValue(SAMPLE_ABOUT);
    vi.spyOn(api, "getDaemonDataDir").mockResolvedValue(SAMPLE_DATA_DIR);
    vi.spyOn(api, "checkDaemonUpdate").mockResolvedValue(SAMPLE_UPDATE_UP_TO_DATE);
  });

  afterEach(() => {
    cleanup();
    delete window.citemineDesktop;
    vi.restoreAllMocks();
  });

  it("displays version, commit hash, build hash, dependencies, and system paths", async () => {
    const onOpenLogs = vi.fn();
    render(<AboutSection onOpenLogs={onOpenLogs} onSuccess={vi.fn()} onError={vi.fn()} />);

    expect(await screen.findByText("c64270a (sea)")).toBeInTheDocument();
    expect(screen.getByText("build 9f8e7d6c5b4a")).toBeInTheDocument();
    expect(screen.getAllByText("v0.1.0").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("AGPL-3.0-only")).toBeInTheDocument();
    expect(screen.getByText("@citemine/docext")).toBeInTheDocument();
    expect(screen.getByText("v0.5.0")).toBeInTheDocument();
    expect(screen.getByText("/Users/test/Library/Application Support/citemine/app.db")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "日志与反馈" }));
    expect(onOpenLogs).toHaveBeenCalledTimes(1);
  });

  it("copies formatted version summary and individual system paths", async () => {
    const copySpy = vi.spyOn(clipboard, "writePlainText").mockResolvedValue(undefined);
    const onSuccess = vi.fn();
    render(<AboutSection onOpenLogs={vi.fn()} onSuccess={onSuccess} onError={vi.fn()} />);

    await screen.findByText("c64270a (sea)");

    fireEvent.click(screen.getByRole("button", { name: "复制版本信息" }));
    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(1));
    const copiedSummary = copySpy.mock.calls[0]?.[0] ?? "";
    expect(copiedSummary).toContain("CiteMine v0.1.0");
    expect(copiedSummary).toContain("Commit: c64270a");
    expect(copiedSummary).toContain("Build: 9f8e7d6c5b4a");
    expect(copiedSummary).toContain("@citemine/docext: 0.5.0");
    expect(onSuccess).toHaveBeenCalledWith({ key: "settings.aboutInfoCopied" });

    fireEvent.click(screen.getByRole("button", { name: "复制路径: 数据目录" }));
    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(2));
    expect(copySpy.mock.calls[1]?.[0]).toBe("/Users/test/Library/Application Support/citemine");
    expect(onSuccess).toHaveBeenCalledWith({ key: "settings.aboutPathCopied" });
  });

  it("shows an error alert and retries loading when fetching fails", async () => {
    vi.spyOn(api, "getDaemonAbout")
      .mockRejectedValueOnce(new Error("Daemon unavailable"))
      .mockResolvedValueOnce(SAMPLE_ABOUT);

    render(<AboutSection onOpenLogs={vi.fn()} onSuccess={vi.fn()} onError={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Daemon unavailable");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("c64270a (sea)")).toBeInTheDocument();
  });

  it("lets the user change data directory and displays restart banner", async () => {
    const updated = {
      ...SAMPLE_DATA_DIR,
      configured: "/Volumes/Work/citemine-data",
      pendingRestart: true,
    };
    const setSpy = vi.spyOn(api, "setDaemonDataDir").mockResolvedValue(updated);
    const onSuccess = vi.fn();
    render(<AboutSection onOpenLogs={vi.fn()} onSuccess={onSuccess} onError={vi.fn()} />);

    await screen.findByText("c64270a (sea)");
    fireEvent.click(await screen.findByRole("button", { name: "更改" }));
    const input = screen.getByPlaceholderText("输入绝对路径…");
    fireEvent.change(input, { target: { value: "/Volumes/Work/citemine-data" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(setSpy).toHaveBeenCalledWith("/Volumes/Work/citemine-data"));
    expect(onSuccess).toHaveBeenCalledWith({ key: "settings.aboutDataDirSaved" });
    expect(await screen.findByRole("status")).toHaveTextContent("/Volumes/Work/citemine-data");
  });

  it("shows Docker upgrade command when a newer release exists in container mode", async () => {
    const copySpy = vi.spyOn(clipboard, "writePlainText").mockResolvedValue(undefined);
    const onSuccess = vi.fn();
    vi.spyOn(api, "checkDaemonUpdate").mockResolvedValue({
      ...SAMPLE_UPDATE_UP_TO_DATE,
      latestVersion: "0.2.0",
      hasUpdate: true,
      releaseUrl: "https://github.com/corvo007/Citemine/releases/tag/v0.2.0",
      deploymentKind: "docker",
    });

    render(<AboutSection onOpenLogs={vi.fn()} onSuccess={onSuccess} onError={vi.fn()} />);

    const expectedCmd = "git pull && CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD) docker compose up -d --build";
    expect(await screen.findByText("发现新版本 v0.2.0")).toBeInTheDocument();
    expect(screen.getByText(expectedCmd)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(copySpy).toHaveBeenCalledWith(expectedCmd));
    expect(onSuccess).toHaveBeenCalledWith({ key: "settings.aboutUpdateDockerCmdCopied" });
  });

  it("keeps passive update check errors silent and surfaces them only after manual click", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failedResult: DaemonUpdateCheck = {
      ...SAMPLE_UPDATE_UP_TO_DATE,
      latestVersion: null,
      error: "GitHub API rate limit exceeded",
    };
    const checkSpy = vi.spyOn(api, "checkDaemonUpdate").mockResolvedValue(failedResult);

    render(<AboutSection onOpenLogs={vi.fn()} onSuccess={vi.fn()} onError={vi.fn()} />);

    await screen.findByText("c64270a (sea)");
    await waitFor(() => expect(checkSpy).toHaveBeenCalledWith(false, expect.any(AbortSignal)));
    expect(screen.queryByText(/检查更新失败/)).not.toBeInTheDocument();
    expect(warnSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
    expect(await screen.findByText(/GitHub API rate limit exceeded/)).toBeInTheDocument();
  });

  it("shows up-to-date status and re-checks when clicking Check for updates", async () => {
    const checkSpy = vi.spyOn(api, "checkDaemonUpdate").mockResolvedValue(SAMPLE_UPDATE_UP_TO_DATE);
    render(<AboutSection onOpenLogs={vi.fn()} onSuccess={vi.fn()} onError={vi.fn()} />);

    expect(await screen.findByText("当前已是最新版本")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
    await waitFor(() => expect(checkSpy).toHaveBeenCalledWith(true));
  });

  it("renders desktop downloaded update state and surfaces busy message when tasks are running", async () => {
    vi.spyOn(platform, "isDesktopApp").mockReturnValue(true);
    const installMock = vi.fn().mockResolvedValue({
      ok: false,
      busy: true,
      message: "后台仍有任务正在运行",
    });
    window.citemineDesktop = {
      languageChanged: vi.fn(),
      getUpdateState: vi.fn().mockResolvedValue({
        status: "downloaded",
        currentVersion: "0.1.0",
        latestVersion: "0.2.0",
        percent: 100,
        releaseUrl: "https://github.com/corvo007/Citemine/releases/tag/v0.2.0",
        canAutoInstall: true,
        message: null,
      }),
      checkForUpdates: vi.fn(),
      installUpdate: installMock,
      onUpdateStateChanged: vi.fn(() => () => {}),
    };

    render(<AboutSection onOpenLogs={vi.fn()} onSuccess={vi.fn()} onError={vi.fn()} />);

    expect(await screen.findByText(/新版本 v0\.2\.0 已下载完成/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "立即重启并更新" }));
    await waitFor(() => expect(installMock).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("后台仍有任务正在运行")).toBeInTheDocument();
  });
});
