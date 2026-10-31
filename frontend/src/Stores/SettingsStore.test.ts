import { describe, expect, it } from "vitest";
import { isSettingsConfigured } from "@/Stores/SettingsStore";
import type { LlmRoleAssignments, SettingsResponse } from "@/Lib/Api/Types";

const assignments: LlmRoleAssignments = {
  planner: "model-planner",
  answer: "model-answer",
  summarizer: "",
  deepResearch: {
    coordinator: "",
    researcher: "model-researcher",
    evaluator: "",
    writer: "",
  },
};

function settingsWith(roles: LlmRoleAssignments): SettingsResponse {
  return {
    llmProviders: [{ enabled: true, apiKey: "sk-live", models: [{ id: "model-planner" }, { id: "model-answer" }] }],
    llmRoleAssignments: roles,
    embedding: { baseUrl: "https://api.siliconflow.cn/v1", apiKey: "sk-live", model: "Qwen/Qwen3-VL-Embedding-8B" },
    reranker: { baseUrl: "https://api.siliconflow.cn/v1", apiKey: "sk-live", model: "Qwen/Qwen3-Reranker-8B" },
  } as unknown as SettingsResponse;
}

describe("settings configured check", () => {
  it("treats default empty settings as unconfigured and planner + answer with a keyed model as configured", () => {
    const empty = {
      llmProviders: [],
      llmRoleAssignments: assignments,
      embedding: { baseUrl: "", apiKey: "", model: "" },
      reranker: { baseUrl: "", apiKey: "", model: "" },
    } as unknown as SettingsResponse;

    expect(isSettingsConfigured(empty)).toBe(false);
    expect(isSettingsConfigured(settingsWith(assignments))).toBe(true);
  });

  it("does not borrow another role's model for a role left empty", () => {
    expect(isSettingsConfigured(settingsWith({ ...assignments, planner: "" }))).toBe(false);
    expect(isSettingsConfigured(settingsWith({ ...assignments, answer: "" }))).toBe(false);
  });

  it("needs no summarizer: it is optional", () => {
    expect(isSettingsConfigured(settingsWith({ ...assignments, summarizer: "" }))).toBe(true);
  });
});
