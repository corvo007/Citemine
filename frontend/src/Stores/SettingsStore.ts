import { create } from "zustand";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import type { SettingsResponse } from "@/Lib/Api/Types";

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

/**
 * Whether nothing is set up yet — no LLM service, and no embedding or reranker address, as on a
 * fresh install — so the app opens the setup wizard. Anything less than that is left to the run
 * itself: a run that needs a missing setting (a required role without a model, no reranker…) is
 * refused before it starts, with a link to Settings.
 */
export function needsOnboarding(settings: SettingsResponse): boolean {
  return (
    settings.llmProviders.length === 0 &&
    settings.embedding.baseUrl.trim().length === 0 &&
    settings.reranker.baseUrl.trim().length === 0
  );
}
