import { create } from "zustand";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import type { SettingsResponse } from "@/Lib/Api/Types";
import { roleModelId, type LlmRoleName } from "@/Types/ModelRoles";

export interface SettingsState {
  settings: SettingsResponse | null;
  loading: boolean;
  error: UiMessage | null;
  load: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set) => {
  // Several shells mount at once (RequireConfigured + Layout, doubled by StrictMode in dev) and each
  // asks for settings. Callers that overlap share one request; a call made after it settles fetches again.
  let inflight: Promise<void> | null = null;
  return {
    settings: null,
    loading: false,
    error: null,
    load: () => {
      if (inflight != null) return inflight;
      set({ loading: true, error: null });
      inflight = api
        .getSettings()
        .then((settings) => set({ settings, loading: false }))
        .catch((error: unknown) => set({ error: readError(error), loading: false }))
        .finally(() => {
          inflight = null;
        });
      return inflight;
    },
  };
});

/** Whether the app is set up for a quick search: planner and answer each have a model with a key, plus embedding and reranker. */
export function isSettingsConfigured(settings: SettingsResponse | null): boolean {
  if (settings == null) return false;
  const enabledProviders = settings.llmProviders.filter((provider) => provider.enabled !== false);
  const providerByModelId = new Map(
    enabledProviders.flatMap((provider) => provider.models.map((model) => [model.id, provider] as const)),
  );
  const roleHasUsableModel = (role: LlmRoleName): boolean => {
    const modelId = roleModelId(settings.llmRoleAssignments, role);
    if (modelId.length === 0) return false;
    const provider = providerByModelId.get(modelId);
    return provider != null && provider.apiKey.trim().length > 0;
  };
  const hasUsableLlm =
    enabledProviders.length > 0 && roleHasUsableModel("planner") && roleHasUsableModel("answer");
  // Require both a baseUrl and a model. apiKey is intentionally NOT required — local vLLM
  // endpoints legitimately run without one, and hosted providers fail loudly at call time.
  const endpointReady = (config: { baseUrl?: string; model?: string }): boolean =>
    (config.baseUrl ?? "").trim().length > 0 && (config.model ?? "").trim().length > 0;
  const hasEmbedding = endpointReady(settings.embedding);
  const hasReranker = endpointReady(settings.reranker);
  return hasUsableLlm && hasEmbedding && hasReranker;
}
