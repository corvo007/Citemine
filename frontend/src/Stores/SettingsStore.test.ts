import { describe, expect, it } from "vitest";
import { isSettingsConfigured, resolveRoleModelId } from "@/Stores/SettingsStore";
import type { LlmRoleAssignments, SettingsResponse } from "@/Lib/Api/Types";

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
      embedding: { baseUrl: "", apiKey: "", model: "" },
      reranker: { baseUrl: "", apiKey: "", model: "" },
    } as unknown as SettingsResponse;
    const configured = {
      llmProviders: [{ enabled: true, apiKey: "sk-live", models: [{ id: "model-default" }, { id: "model-answer" }] }],
      llmRoleAssignments: assignments,
      embedding: { baseUrl: "https://api.siliconflow.cn/v1", apiKey: "sk-live", model: "Qwen/Qwen3-VL-Embedding-8B" },
      reranker: { baseUrl: "https://api.siliconflow.cn/v1", apiKey: "sk-live", model: "Qwen/Qwen3-Reranker-8B" },
    } as unknown as SettingsResponse;

    expect(isSettingsConfigured(empty)).toBe(false);
    expect(isSettingsConfigured(configured)).toBe(true);
  });

  it("accepts explicit role assignments when the default model is intentionally empty", () => {
    const explicitAssignments: LlmRoleAssignments = {
      defaultModelId: "",
      planner: "planner-model",
      answer: "answer-model",
      summarizer: "answer-model",
      deepResearch: {
        coordinator: "dr-model",
        researcher: "dr-model",
        evaluator: "dr-model",
        writer: "dr-model",
      },
    };
    const configured = {
      llmProviders: [
        {
          enabled: true,
          apiKey: "sk-live",
          models: [{ id: "planner-model" }, { id: "answer-model" }, { id: "dr-model" }],
        },
      ],
      llmRoleAssignments: explicitAssignments,
      embedding: { baseUrl: "http://127.0.0.1:8001", apiKey: "", model: "local-embed" },
      reranker: { baseUrl: "http://127.0.0.1:8002", apiKey: "", model: "local-rerank" },
      llm: {
        planner: { baseUrl: "https://llm.example/v1", apiKey: "sk-live" },
        answer: { baseUrl: "https://llm.example/v1", apiKey: "sk-live" },
      },
    } as unknown as SettingsResponse;

    expect(isSettingsConfigured(configured)).toBe(true);
  });
});
