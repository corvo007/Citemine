import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OnboardingPage } from "@/Pages/OnboardingPage";

const apiMock = vi.hoisted(() => ({
  getSettings: vi.fn(),
  getDaemonDataDir: vi.fn(),
  healthcheck: vi.fn(),
  saveNetwork: vi.fn(),
  downloadLocalModels: vi.fn(),
  testModel: vi.fn(),
  saveLlmProviders: vi.fn(),
  saveEmbedding: vi.fn(),
  saveReranker: vi.fn(),
  saveLlmRoles: vi.fn(),
  zoteroStatus: vi.fn(),
  testZotero: vi.fn(),
  saveZotero: vi.fn(),
  getMcpClients: vi.fn(),
}));
const errors = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string,
      readonly payload?: unknown,
    ) {
      super(message);
    }
  }
  return { ApiError };
});
vi.mock("@/Lib/Api/Client", () => ({ api: apiMock, ApiError: errors.ApiError }));

const settings = vi.hoisted(() => ({
  network: { proxy: { enabled: false, url: "", bypass: [] as string[] } },
  zotero: { baseUrl: "http://localhost:23119", bbtToken: "", timeoutMs: 30000, pathMappings: [] },
  llmProviders: [],
  embedding: { provider: "siliconflow", baseUrl: "", apiKey: "", model: "Qwen/Qwen3-VL-Embedding-8B" },
  reranker: { provider: "siliconflow", baseUrl: "", apiKey: "", model: "Qwen/Qwen3-Reranker-8B" },
}));
vi.mock("@/Stores/SettingsStore", () => ({
  useSettingsStore: () => ({ settings, loading: false, load: vi.fn() }),
  needsOnboarding: () => true,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));

function advanceToStep3() {
  render(
    <MemoryRouter>
      <OnboardingPage />
    </MemoryRouter>,
  );
  // Step 1 must not trigger local model download yet.
  expect(apiMock.downloadLocalModels).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "onboarding.startSetup" }));
  // Step 2: skip straight to Step 3.
  fireEvent.click(screen.getByRole("button", { name: "onboarding.skipStep" }));
}

function openSiliconFlow(key: string) {
  advanceToStep3();
  fireEvent.click(screen.getByText("onboarding.siliconflowTitle"));
  fireEvent.change(screen.getByLabelText("onboarding.apiKeyLabel"), { target: { value: key } });
  fireEvent.click(screen.getByRole("button", { name: "onboarding.saveAndContinue" }));
}

beforeEach(() => {
  for (const fn of Object.values(apiMock)) fn.mockResolvedValue(undefined);
  apiMock.getDaemonDataDir.mockResolvedValue({
    active: "/data",
    configured: "/data",
    defaultDir: "/data",
    pendingRestart: false,
    lockedReason: null,
    syncWarning: false,
  });
  apiMock.healthcheck.mockResolvedValue({
    results: [
      { service: "embedding", status: "ok", latencyMs: 12 },
      { service: "reranker", status: "ok", latencyMs: 15 },
    ],
    summary: { total: 2, ok: 2, error: 0, skipped: 0 },
  });
  apiMock.zoteroStatus.mockResolvedValue({ available: false, bridgeAvailable: null });
  apiMock.getMcpClients.mockResolvedValue({
    available: true,
    unavailableReason: null,
    invocation: { command: "/usr/local/bin/citemine", args: ["mcp"] },
    standardConfigJson: "{}",
    clients: [],
  });
  apiMock.downloadLocalModels.mockResolvedValue({
    source: "downloaded",
    dir: "/data/models",
    state: "ready",
    extractionReady: true,
    discourseReady: true,
    totalBytes: 1,
    receivedBytes: 1,
    endpoint: null,
    error: null,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("OnboardingPage 5-step wizard", () => {
  it("defers local model download until leaving Step 2 and checks LLM + retrieval models before saving", async () => {
    apiMock.testModel.mockResolvedValue({ model: "deepseek-ai/DeepSeek-V4.1-Flash", text: "OK" });
    openSiliconFlow("sk-good");
    expect(await screen.findByText("onboarding.step4Title")).toBeInTheDocument();
    expect(apiMock.downloadLocalModels).toHaveBeenCalled();
    const [body] = apiMock.testModel.mock.calls[0] ?? [];
    expect(body).toMatchObject({ provider: { apiKey: "sk-good" }, model: { thinking: "disabled" } });
    expect(apiMock.healthcheck).toHaveBeenCalledWith(["embedding", "reranker"], expect.any(Object));
    expect(apiMock.saveLlmProviders).toHaveBeenCalledOnce();
  });

  it("checks and saves an international key against siliconflow.com", async () => {
    apiMock.testModel.mockResolvedValue({ model: "deepseek-ai/DeepSeek-V4.1-Flash", text: "OK" });
    advanceToStep3();
    fireEvent.click(screen.getByText("onboarding.siliconflowTitle"));
    fireEvent.click(screen.getByText("onboarding.regionGlobal"));
    fireEvent.change(screen.getByLabelText("onboarding.apiKeyLabel"), { target: { value: "sk-intl" } });
    fireEvent.click(screen.getByRole("button", { name: "onboarding.saveAndContinue" }));
    expect(await screen.findByText("onboarding.step4Title")).toBeInTheDocument();
    const [body] = apiMock.testModel.mock.calls[0] ?? [];
    expect(body).toMatchObject({ provider: { apiHost: "https://api.siliconflow.com/v1", apiKey: "sk-intl" } });
  });

  it("keeps a rejected key unsaved and refuses unverified bypass on 502 AUTH_ERROR", async () => {
    apiMock.testModel.mockRejectedValue(
      new errors.ApiError(502, "401 Invalid API key", { error: "401 Invalid API key", code: "AUTH_ERROR" }),
    );
    openSiliconFlow("sk-wrong");
    expect(await screen.findByText(/验证失败|was rejected|keyRejected/)).toBeInTheDocument();
    expect(apiMock.saveLlmProviders).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "onboarding.saveUnverified" })).toBeNull();
  });

  it("ignores an invalid hidden proxy URL when proxy is toggled back off in Step 2", async () => {
    render(
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "onboarding.startSetup" }));
    const toggle = screen.getByRole("checkbox");
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText("network.proxyUrlLabel"), {
      target: { value: "socks4://127.0.0.1:1080" },
    });
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "onboarding.saveAndContinue" }));
    expect(await screen.findByText("onboarding.siliconflowTitle")).toBeInTheDocument();
    expect(apiMock.saveNetwork).not.toHaveBeenCalled();
  });

  it("offers to save anyway when the check itself could not run", async () => {
    apiMock.testModel.mockRejectedValue(new errors.ApiError(0, "unreachable"));
    openSiliconFlow("sk-maybe");
    const saveAnyway = await screen.findByRole("button", { name: "onboarding.saveUnverified" });
    expect(apiMock.saveLlmProviders).not.toHaveBeenCalled();
    fireEvent.click(saveAnyway);
    await waitFor(() => expect(apiMock.saveLlmProviders).toHaveBeenCalledOnce());
    expect(apiMock.testModel).toHaveBeenCalledOnce();
  });

  it("blocks saving when embedding verification fails with a non-transient error", async () => {
    apiMock.testModel.mockResolvedValue({ model: "deepseek-ai/DeepSeek-V4.1-Flash", text: "OK" });
    apiMock.healthcheck.mockResolvedValue({
      results: [
        { service: "embedding", status: "error", latencyMs: 10, error: "404 model not found" },
        { service: "reranker", status: "ok", latencyMs: 10 },
      ],
      summary: { total: 2, ok: 1, error: 1, skipped: 0 },
    });
    openSiliconFlow("sk-bad-embed");
    expect(await screen.findByText(/404 model not found|verifyEmbeddingFailed/)).toBeInTheDocument();
    expect(apiMock.saveLlmProviders).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "onboarding.saveUnverified" })).toBeNull();
  });

  it("keeps the model form and its draft when going back from MCP", async () => {
    advanceToStep3();
    fireEvent.click(screen.getByText("onboarding.customTitle"));
    fireEvent.change(screen.getByLabelText("onboarding.apiHostLabel"), {
      target: { value: "https://llm.example/v1" },
    });
    fireEvent.change(screen.getByLabelText("onboarding.apiKeyLabel"), { target: { value: "sk-test" } });
    fireEvent.change(screen.getByLabelText("onboarding.chatModelLabel"), { target: { value: "custom-chat" } });
    fireEvent.click(screen.getByRole("button", { name: "onboarding.retSourceSame" }));
    fireEvent.change(screen.getByLabelText("onboarding.embeddingModelLabel"), { target: { value: "custom-embed" } });
    fireEvent.click(screen.getByRole("button", { name: "onboarding.saveAndContinue" }));
    expect(await screen.findByRole("heading", { name: "onboarding.step4Title" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "onboarding.customHeading" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "onboarding.prevStep" }));
    expect(screen.getByRole("heading", { name: "onboarding.customHeading" })).toBeVisible();
    expect(screen.getByLabelText("onboarding.apiHostLabel")).toHaveValue("https://llm.example/v1");
    expect(screen.getByLabelText("onboarding.apiKeyLabel")).toHaveValue("sk-test");
    expect(screen.getByLabelText("onboarding.chatModelLabel")).toHaveValue("custom-chat");
    expect(screen.getByLabelText("onboarding.embeddingModelLabel")).toHaveValue("custom-embed");
    expect(screen.getByRole("button", { name: "onboarding.retSourceSame", pressed: true })).toBeVisible();
  });

  it("reaches Step 5 Zotero bidirectional check and verifies/saves Debug Bridge Token", async () => {
    apiMock.testModel.mockResolvedValue({ model: "deepseek-ai/DeepSeek-V4.1-Flash", text: "OK" });
    apiMock.zoteroStatus.mockResolvedValue({ available: true, bridgeAvailable: null });
    apiMock.testZotero.mockResolvedValue({ available: true, bridgeAvailable: true });
    openSiliconFlow("sk-good");
    expect(await screen.findByText("onboarding.step4Title")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "onboarding.skipStep" }));
    expect(await screen.findByText("onboarding.step5Title")).toBeInTheDocument();
    expect(await screen.findByText("zotero.connected")).toBeInTheDocument();
    expect(screen.getByText("zotero.bridgeNoToken")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("onboarding.zoteroBridgeTokenLabel"), {
      target: { value: "bbt-secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: "onboarding.zoteroBridgeVerifySave" }));
    await waitFor(() =>
      expect(apiMock.testZotero).toHaveBeenCalledWith(expect.objectContaining({ bbtToken: "bbt-secret" })),
    );
    await waitFor(() =>
      expect(apiMock.saveZotero).toHaveBeenCalledWith(expect.objectContaining({ bbtToken: "bbt-secret" })),
    );
  });

  it.each(["container", "remote"] as const)(
    "omits Step 4 (MCP) and routes Step 3 <-> Step 5 directly in %s deployment",
    async (reason) => {
      apiMock.getMcpClients.mockResolvedValue({
        available: false,
        unavailableReason: reason,
        invocation: { command: "/app/node", args: ["/app/citemine.js", "mcp"] },
        standardConfigJson: "",
        clients: [],
      });
      apiMock.testModel.mockResolvedValue({ model: "deepseek-ai/DeepSeek-V4.1-Flash", text: "OK" });
      openSiliconFlow("sk-good");
      expect(await screen.findByText("onboarding.step5Title")).toBeInTheDocument();
      expect(screen.queryByText("onboarding.stepLabelMcp")).not.toBeInTheDocument();
      expect(screen.queryByText("onboarding.step4Title")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "onboarding.prevStep" }));
      expect(await screen.findByRole("heading", { name: "onboarding.siliconflowHeading" })).toBeVisible();
      expect(screen.getByLabelText("onboarding.apiKeyLabel")).toHaveValue("sk-good");
    },
  );
});
