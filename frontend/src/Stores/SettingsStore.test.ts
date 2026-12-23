import { describe, expect, it } from "vitest";
import { needsOnboarding } from "@/Stores/SettingsStore";
import type { LlmRoleAssignments, SettingsResponse } from "@/Lib/Api/Types";

const noRoles: LlmRoleAssignments = {
  planner: "",
  answer: "",
  judge: "",
  summarizer: "",
  deepResearch: { coordinator: "", researcher: "", evaluator: "", writer: "" },
};

const fresh = {
  llmProviders: [],
  llmRoleAssignments: noRoles,
  embedding: { baseUrl: "", apiKey: "", model: "Qwen/Qwen3-VL-Embedding-8B" },
  reranker: { baseUrl: "", apiKey: "", model: "Qwen/Qwen3-Reranker-8B" },
} as unknown as SettingsResponse;

describe("onboarding check", () => {
  it("opens the wizard on a fresh install, where nothing is set up", () => {
    expect(needsOnboarding(fresh)).toBe(true);
  });

  it("leaves a partly set-up install to the run-start check: roles without a model do not send it to the wizard", () => {
    const providerOnly = {
      ...fresh,
      llmProviders: [{ enabled: true, apiKey: "sk-live", models: [{ id: "model-a" }] }],
    } as unknown as SettingsResponse;
    expect(needsOnboarding(providerOnly)).toBe(false);
    const embeddingOnly = {
      ...fresh,
      embedding: { baseUrl: "https://api.siliconflow.cn/v1", apiKey: "", model: "Qwen/Qwen3-VL-Embedding-8B" },
    } as unknown as SettingsResponse;
    expect(needsOnboarding(embeddingOnly)).toBe(false);
  });
});
