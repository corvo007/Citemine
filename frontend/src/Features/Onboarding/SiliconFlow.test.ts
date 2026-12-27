import { describe, expect, it } from "vitest";
import { buildSiliconFlowConfig } from "@/Features/Onboarding/SiliconFlow";
import type { SettingsResponse } from "@/Lib/Api/Types";

describe("SiliconFlow onboarding config", () => {
  it("builds one-key LLM, embedding, reranker, and an explicit model for every role", () => {
    const config = buildSiliconFlowConfig("sk-test", "cn", {
      embedding: { model: "Qwen/Qwen3-VL-Embedding-8B" },
      reranker: { model: "Qwen/Qwen3-Reranker-8B" },
    } as SettingsResponse);

    expect(config.provider).toMatchObject({
      id: "prov_siliconflow",
      name: "SiliconFlow",
      type: "openai",
      apiHost: "https://api.siliconflow.cn/v1",
      apiKey: "sk-test",
    });
    expect(config.provider.models.map((m) => m.id)).toEqual([
      "sf_deepseek_v41_flash",
      "sf_deepseek_v41_flash_planner",
      "sf_deepseek_v41_flash_judge",
    ]);
    expect(config.provider.models[1]?.thinking).toBe("disabled");
    expect(config.provider.models[2]?.thinking).toBe("disabled");
    expect(config.embedding).toMatchObject({
      provider: "siliconflow",
      baseUrl: "https://api.siliconflow.cn/v1",
      apiKey: "sk-test",
    });
    expect(config.reranker).toMatchObject({
      provider: "siliconflow",
      baseUrl: "https://api.siliconflow.cn/v1",
      apiKey: "sk-test",
    });
    // All 8 roles get a model of their own; none is left to fall back on a default.
    expect(config.roleAssignments).toEqual({
      planner: "sf_deepseek_v41_flash_planner",
      answer: "sf_deepseek_v41_flash",
      judge: "sf_deepseek_v41_flash_judge",
      summarizer: "sf_deepseek_v41_flash",
      deepResearch: {
        coordinator: "sf_deepseek_v41_flash",
        researcher: "sf_deepseek_v41_flash",
        evaluator: "sf_deepseek_v41_flash",
        writer: "sf_deepseek_v41_flash",
      },
    });
  });

  it("points every service at the international host for a siliconflow.com key", () => {
    const config = buildSiliconFlowConfig("sk-test", "global", {
      embedding: { model: "Qwen/Qwen3-VL-Embedding-8B" },
      reranker: { model: "Qwen/Qwen3-Reranker-8B" },
    } as SettingsResponse);
    expect(config.provider.apiHost).toBe("https://api.siliconflow.com/v1");
    expect(config.embedding.baseUrl).toBe("https://api.siliconflow.com/v1");
    expect(config.reranker.baseUrl).toBe("https://api.siliconflow.com/v1");
  });
});
