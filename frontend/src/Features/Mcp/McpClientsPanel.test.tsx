import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/Lib/I18n";
import { api } from "@/Lib/Api/Client";
import type { McpClientsResponse } from "@/Types/McpSetup";
import { McpClientsPanel } from "./McpClientsPanel";

const SAMPLE_RESPONSE: McpClientsResponse = {
  available: true,
  unavailableReason: null,
  invocation: { command: "/Applications/CiteMine.app/Contents/Resources/citemine/citemine", args: ["mcp"] },
  standardConfigJson: JSON.stringify(
    { mcpServers: { citemine: { command: "/Applications/CiteMine.app/Contents/Resources/citemine/citemine", args: ["mcp"] } } },
    null,
    2,
  ),
  clients: [
    {
      id: "claude-code",
      name: "Claude Code",
      configPath: "/Users/test/.claude.json",
      installed: true,
      state: "not_configured",
      existingCommand: null,
      error: null,
    },
    {
      id: "codex",
      name: "Codex",
      configPath: "/Users/test/.codex/config.toml",
      installed: true,
      state: "outdated",
      existingCommand: "/Old/CiteMine.app/Contents/Resources/citemine/citemine mcp",
      error: null,
    },
    {
      id: "cursor",
      name: "Cursor",
      configPath: "/Users/test/.cursor/mcp.json",
      installed: false,
      state: "not_configured",
      existingCommand: null,
      error: null,
    },
  ],
};

describe("McpClientsPanel", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("zh");
    vi.spyOn(api, "getMcpClients").mockResolvedValue(SAMPLE_RESPONSE);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows detected clients by default and lets user install one", async () => {
    const updatedClients = SAMPLE_RESPONSE.clients.map((c) =>
      c.id === "claude-code" ? { ...c, state: "configured" as const } : c,
    );
    const applySpy = vi.spyOn(api, "applyMcpClientsAction").mockResolvedValue({
      outcomes: [{ id: "claude-code", ok: true, status: "installed", backupPath: null, error: null }],
      clients: updatedClients,
    });
    const onSuccess = vi.fn();

    render(<McpClientsPanel onSuccess={onSuccess} onError={vi.fn()} />);

    expect(await screen.findByText("Claude Code")).toBeInTheDocument();
    expect(screen.getByText("Codex")).toBeInTheDocument();
    expect(screen.queryByText("Cursor")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "一键配置" }));
    await waitFor(() =>
      expect(applySpy).toHaveBeenCalledWith({
        action: "install",
        clientIds: ["claude-code"],
        force: false,
      }),
    );
    expect(onSuccess).toHaveBeenCalledWith({
      key: "settings.mcpInstalledMsg",
      values: { name: "Claude Code" },
    });
    expect(await screen.findByText("已配置")).toBeInTheDocument();
  });

  it("supports configuring all detected actionable clients in one click", async () => {
    const updatedClients = SAMPLE_RESPONSE.clients.map((c) =>
      c.installed ? { ...c, state: "configured" as const } : c,
    );
    const applySpy = vi.spyOn(api, "applyMcpClientsAction").mockResolvedValue({
      outcomes: [
        { id: "claude-code", ok: true, status: "installed", backupPath: null, error: null },
        { id: "codex", ok: true, status: "updated", backupPath: null, error: null },
      ],
      clients: updatedClients,
    });
    const onSuccess = vi.fn();

    render(<McpClientsPanel onSuccess={onSuccess} onError={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "全部一键配置（2）" }));
    await waitFor(() =>
      expect(applySpy).toHaveBeenCalledWith({
        action: "install",
        clientIds: ["claude-code", "codex"],
        force: false,
      }),
    );
    expect(onSuccess).toHaveBeenCalledWith({
      key: "settings.mcpInstalledAllMsg",
      values: { count: 2 },
    });
  });

  it("hides itself in compact mode when remote deployment disables local setup", async () => {
    vi.spyOn(api, "getMcpClients").mockResolvedValue({
      ...SAMPLE_RESPONSE,
      available: false,
      unavailableReason: "remote",
      standardConfigJson: "",
      clients: [],
    });
    const { container } = render(<McpClientsPanel compact />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("shows a plain unavailable notice without a copy-JSON button in container deployments", async () => {
    vi.spyOn(api, "getMcpClients").mockResolvedValue({
      ...SAMPLE_RESPONSE,
      available: false,
      unavailableReason: "container",
      standardConfigJson: "",
      clients: [],
    });
    render(<McpClientsPanel />);
    expect(await screen.findByText("容器部署模式下不提供一键配置宿主机 AI 助手功能。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "复制标准 JSON" })).not.toBeInTheDocument();
  });

  it("shows translocated guidance even in compact mode", async () => {
    vi.spyOn(api, "getMcpClients").mockResolvedValue({
      ...SAMPLE_RESPONSE,
      available: false,
      unavailableReason: "translocated",
      clients: [],
    });
    render(<McpClientsPanel compact />);
    expect(
      await screen.findByText("请先将 CiteMine.app 拖入「应用程序」文件夹后重新打开，再进行一键 MCP 配置。"),
    ).toBeInTheDocument();
  });
});
