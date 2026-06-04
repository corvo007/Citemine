import { create } from "zustand";
import { api } from "@/lib/api/client";
import type { LlmRoleAssignments, SettingsResponse } from "@/types/api";

export interface SettingsState {
  settings: SettingsResponse | null;
  loading: boolean;
  error: string | null;
  load: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  settings: null,
  loading: false,
  error: null,
  load: async () => {
    set({ loading: true, error: null });
    try {
      set({ settings: await api.getSettings(), loading: false });
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error), loading: false });
    }
  },
}));

export function resolveRoleModelId(assignments: LlmRoleAssignments, rolePath: string): string {
  const direct = readRole(assignments, rolePath);
  return direct.length > 0 ? direct : assignments.defaultModelId;
}

export function isSettingsConfigured(settings: SettingsResponse | null): boolean {
  if (settings == null) return false;
  const enabledProviders = settings.llmProviders.filter((provider) => provider.enabled !== false);
  const providerByModelId = new Map(
    enabledProviders.flatMap((provider) => provider.models.map((model) => [model.id, provider] as const)),
  );
  const roleHasUsableModel = (rolePath: string): boolean => {
    const modelId = resolveRoleModelId(settings.llmRoleAssignments, rolePath);
    if (modelId.length === 0) return false;
    const provider = providerByModelId.get(modelId);
    return provider != null && provider.apiKey.trim().length > 0;
  };
  const hasUsableLlm =
    enabledProviders.length > 0 && roleHasUsableModel("planner") && roleHasUsableModel("answer");
  const hasEmbedding = settings.embedding.baseUrl.trim().length > 0;
  const hasReranker = settings.reranker.baseUrl.trim().length > 0;
  return hasUsableLlm && hasEmbedding && hasReranker;
}

function readRole(assignments: LlmRoleAssignments, rolePath: string): string {
  if (rolePath === "planner" || rolePath === "answer" || rolePath === "summarizer") return assignments[rolePath];
  if (rolePath.startsWith("deepResearch.")) {
    const role = rolePath.slice("deepResearch.".length);
    if (role === "coordinator" || role === "researcher" || role === "evaluator" || role === "writer") {
      return assignments.deepResearch[role];
    }
  }
  return "";
}
