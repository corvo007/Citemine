import type {
  EmbeddingConfig,
  LlmProviderConfig,
  LlmRoleAssignments,
  RerankerConfig,
  SettingsResponse,
} from "@/Lib/Api/Types";

/**
 * SiliconFlow runs two separate platforms: siliconflow.cn (mainland China) and siliconflow.com (international).
 * Accounts and keys are per platform, so a key only works on the API host of the site that issued it.
 */
export const SILICONFLOW_REGIONS = {
  cn: { host: "https://api.siliconflow.cn/v1", keyPage: "https://cloud.siliconflow.cn/account/ak" },
  global: { host: "https://api.siliconflow.com/v1", keyPage: "https://cloud.siliconflow.com/account/ak" },
} as const;
export type SiliconFlowRegion = keyof typeof SILICONFLOW_REGIONS;
export const SILICONFLOW_PROVIDER_ID = "prov_siliconflow";
export const SILICONFLOW_MODEL_ID = "sf_deepseek_v41_flash";
/** Planner sits on the quick-search critical path, so its entry turns thinking off. */
export const SILICONFLOW_PLANNER_MODEL_ID = "sf_deepseek_v41_flash_planner";

export interface SiliconFlowConfig {
  provider: LlmProviderConfig;
  embedding: EmbeddingConfig;
  reranker: RerankerConfig;
  roleAssignments: LlmRoleAssignments;
}

export function buildSiliconFlowConfig(
  apiKey: string,
  region: SiliconFlowRegion,
  current: SettingsResponse,
): SiliconFlowConfig {
  const { host } = SILICONFLOW_REGIONS[region];
  const provider: LlmProviderConfig = {
    id: SILICONFLOW_PROVIDER_ID,
    name: "SiliconFlow",
    type: "openai",
    apiHost: host,
    apiKey,
    enabled: true,
    models: [
      {
        id: SILICONFLOW_MODEL_ID,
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
      baseUrl: host,
      apiKey,
    },
    reranker: {
      ...current.reranker,
      provider: "siliconflow",
      baseUrl: host,
      apiKey,
    },
    // Every role is chosen explicitly (nothing falls back to a default model); the planner takes the no-thinking entry.
    roleAssignments: {
      planner: SILICONFLOW_PLANNER_MODEL_ID,
      answer: SILICONFLOW_MODEL_ID,
      judge: SILICONFLOW_MODEL_ID,
      summarizer: SILICONFLOW_MODEL_ID,
      deepResearch: {
        coordinator: SILICONFLOW_MODEL_ID,
        researcher: SILICONFLOW_MODEL_ID,
        evaluator: SILICONFLOW_MODEL_ID,
        writer: SILICONFLOW_MODEL_ID,
      },
    },
  };
}
