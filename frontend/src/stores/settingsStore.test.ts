import { describe, expect, it } from "vitest";
import { isSettingsConfigured, resolveRoleModelId } from "@/stores/settingsStore";
import type { LlmRoleAssignments, SettingsResponse } from "@/types/api";

const assignments: LlmRoleAssignments = {
  defaultModelId: "model-default",
  planner: "",
  answer: "model-answer",
  summarizer: "",
  deepResearch: {
    coordinator: "",
    researcher: "model-researcher",
    evaluator: "",
    writer: "",
  },
};

describe("settings role resolution", () => {
  it("uses default model for empty roles and keeps overrides", () => {
    expect(resolveRoleModelId(assignments, "planner")).toBe("model-default");
    expect(resolveRoleModelId(assignments, "answer")).toBe("model-answer");
    expect(resolveRoleModelId(assignments, "deepResearch.coordinator")).toBe("model-default");
    expect(resolveRoleModelId(assignments, "deepResearch.researcher")).toBe("model-researcher");
  });

  it("treats default empty settings as unconfigured and SiliconFlow one-key settings as configured", () => {
    const empty = {
      llmProviders: [],
      llmRoleAssignments: assignments,
      embedding: { baseUrl: "", apiKey: "" },
      reranker: { baseUrl: "", apiKey: "" },
    } as unknown as SettingsResponse;
    const configured = {
      llmProviders: [{ enabled: true, apiKey: "sk-live", models: [{ id: "model-default" }] }],
      llmRoleAssignments: assignments,
      embedding: { baseUrl: "https://api.siliconflow.cn/v1", apiKey: "sk-live" },
      reranker: { baseUrl: "https://api.siliconflow.cn/v1", apiKey: "sk-live" },
    } as unknown as SettingsResponse;

    expect(isSettingsConfigured(empty)).toBe(false);
    expect(isSettingsConfigured(configured)).toBe(true);
  });
});
