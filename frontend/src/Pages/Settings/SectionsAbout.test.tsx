import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/Lib/I18n";
import { api } from "@/Lib/Api/Client";
import * as clipboard from "@/Features/Export/Clipboard";
import type { DaemonAbout } from "@/Types/Daemon";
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

describe("AboutSection", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("zh");
    vi.spyOn(api, "getDaemonAbout").mockResolvedValue(SAMPLE_ABOUT);
    vi.spyOn(api, "getDaemonDataDir").mockResolvedValue(SAMPLE_DATA_DIR);
  });

  afterEach(() => {
    cleanup();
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
});
