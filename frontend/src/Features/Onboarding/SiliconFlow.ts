import type {
  EmbeddingConfig,
  LlmProviderConfig,
  LlmRoleAssignments,
  RerankerConfig,
  SettingsResponse,
} from "@/Lib/Api/Types";

export const SILICONFLOW_HOST = "https://api.siliconflow.cn/v1";
export const SILICONFLOW_PROVIDER_ID = "prov_siliconflow";
export const SILICONFLOW_DEFAULT_MODEL_ID = "sf_deepseek_v41_flash";
/** Planner sits on the quick-search critical path, so its entry turns thinking off. */
export const SILICONFLOW_PLANNER_MODEL_ID = "sf_deepseek_v41_flash_planner";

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
        name: "DeepSeek V4.1 Flash",
        model: "deepseek-ai/DeepSeek-V4.1-Flash",
        maxTokens: 8192,
        temperature: 0.3,
      },
      {
        id: SILICONFLOW_PLANNER_MODEL_ID,
        name: "DeepSeek V4.1 Flash (planner, no thinking)",
        model: "deepseek-ai/DeepSeek-V4.1-Flash",
        maxTokens: 8192,
        temperature: 0.2,
        thinking: "disabled",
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
      planner: SILICONFLOW_PLANNER_MODEL_ID,
      answer: "",
      summarizer: "",
      deepResearch: { coordinator: "", researcher: "", evaluator: "", writer: "" },
    },
  };
}
