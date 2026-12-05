import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OnboardingPage } from "@/Pages/OnboardingPage";

const apiMock = vi.hoisted(() => ({
  getSettings: vi.fn(),
  downloadLocalModels: vi.fn(),
  testModel: vi.fn(),
  saveLlmProviders: vi.fn(),
  saveEmbedding: vi.fn(),
  saveReranker: vi.fn(),
  saveLlmRoles: vi.fn(),
}));
const errors = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  }
  return { ApiError };
});
vi.mock("@/Lib/Api/Client", () => ({ api: apiMock, ApiError: errors.ApiError }));

const settings = vi.hoisted(() => ({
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

function openSiliconFlow(key: string) {
  render(
    <MemoryRouter>
      <OnboardingPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText("onboarding.useSiliconFlow"));
  fireEvent.change(screen.getByLabelText("API Key"), { target: { value: key } });
  fireEvent.click(screen.getByRole("button", { name: "onboarding.saveConfig" }));
}

beforeEach(() => {
  for (const fn of Object.values(apiMock)) fn.mockResolvedValue(undefined);
  // Models already in place: the download line shows nothing.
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

describe("OnboardingPage key check", () => {
  it("checks the key with the planner model before saving", async () => {
    apiMock.testModel.mockResolvedValue({ model: "deepseek-ai/DeepSeek-V4.1-Flash", text: "OK" });
    openSiliconFlow("sk-good");
    expect(await screen.findByText("onboarding.doneTitle")).toBeInTheDocument();
    const [body] = apiMock.testModel.mock.calls[0] ?? [];
    expect(body).toMatchObject({ provider: { apiKey: "sk-good" }, model: { thinking: "disabled" } });
    expect(apiMock.saveLlmProviders).toHaveBeenCalledOnce();
  });

  it("checks and saves an international key against siliconflow.com, with its own key page", async () => {
    apiMock.testModel.mockResolvedValue({ model: "deepseek-ai/DeepSeek-V4.1-Flash", text: "OK" });
    render(
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText("onboarding.useSiliconFlow"));
    expect(screen.getByText("onboarding.getSiliconFlowKey")).toHaveAttribute("href", "https://cloud.siliconflow.cn/account/ak");
    fireEvent.change(screen.getByLabelText(/onboarding.siliconFlowSite/), { target: { value: "global" } });
    expect(screen.getByText("onboarding.getSiliconFlowKey")).toHaveAttribute("href", "https://cloud.siliconflow.com/account/ak");
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "sk-intl" } });
    fireEvent.click(screen.getByRole("button", { name: "onboarding.saveConfig" }));
    expect(await screen.findByText("onboarding.doneTitle")).toBeInTheDocument();
    const [body] = apiMock.testModel.mock.calls[0] ?? [];
    expect(body).toMatchObject({ provider: { apiHost: "https://api.siliconflow.com/v1", apiKey: "sk-intl" } });
  });

  it("keeps a rejected key unsaved and says so", async () => {
    apiMock.testModel.mockRejectedValue(new errors.ApiError(401, "401 status code (no body)"));
    openSiliconFlow("sk-wrong");
    expect(await screen.findByText(/验证失败|was rejected/)).toBeInTheDocument();
    expect(apiMock.saveLlmProviders).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "onboarding.saveUnverified" })).toBeNull();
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
});
