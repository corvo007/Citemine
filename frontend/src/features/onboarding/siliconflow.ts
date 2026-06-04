import type {
  EmbeddingConfig,
  LlmProviderConfig,
  LlmRoleAssignments,
  RerankerConfig,
  SettingsResponse,
} from "@/types/api";

export const SILICONFLOW_HOST = "https://api.siliconflow.cn/v1";
export const SILICONFLOW_PROVIDER_ID = "prov_siliconflow";
export const SILICONFLOW_DEFAULT_MODEL_ID = "sf_deepseek_v3";

export interface SiliconFlowConfig {
  provider: LlmProviderConfig;
  embedding: EmbeddingConfig;
  reranker: RerankerConfig;
  roleAssignments: LlmRoleAssignments;
}

export function buildSiliconFlowConfig(apiKey: string, current: SettingsResponse): SiliconFlowConfig {
  const provider: LlmProviderConfig = {
    id: SILICONFLOW_PROVIDER_ID,
    name: "SiliconFlow",
    type: "openai",
    apiHost: SILICONFLOW_HOST,
    apiKey,
    enabled: true,
    models: [
      {
        id: SILICONFLOW_DEFAULT_MODEL_ID,
        name: "DeepSeek V3.2",
        model: "deepseek-ai/DeepSeek-V3.2",
        maxTokens: 8192,
        temperature: 0.3,
      },
    ],
  };

  return {
    provider,
    embedding: {
      ...current.embedding,
      provider: "siliconflow",
      baseUrl: SILICONFLOW_HOST,
      apiKey,
    },
    reranker: {
      ...current.reranker,
      provider: "siliconflow",
      baseUrl: SILICONFLOW_HOST,
      apiKey,
    },
    roleAssignments: {
      defaultModelId: SILICONFLOW_DEFAULT_MODEL_ID,
      planner: "",
      answer: "",
      summarizer: "",
      deepResearch: { coordinator: "", researcher: "", evaluator: "", writer: "" },
    },
  };
}
