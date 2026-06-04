import { describe, expect, it } from "vitest";
import { buildSiliconFlowConfig } from "@/features/onboarding/siliconflow";
import type { SettingsResponse } from "@/types/api";

describe("SiliconFlow onboarding config", () => {
  it("builds one-key LLM, embedding, reranker, and default role assignments", () => {
    const config = buildSiliconFlowConfig("sk-test", {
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
    expect(config.provider.models[0]?.id).toBe("sf_deepseek_v3");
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
    expect(config.roleAssignments.defaultModelId).toBe("sf_deepseek_v3");
  });
});
