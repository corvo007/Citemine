import { create, type StoreApi, type UseBoundStore } from "zustand";
import { api } from "@/lib/api/client";
import { readError } from "@/lib/errors";
import type { UiMessage } from "@/lib/i18n/message";
import type { LibraryListResponse, LibrarySummary } from "@/types/api";

type LibraryApi = Pick<typeof api, "listLibraries">;

export interface LibraryState {
  libraries: LibrarySummary[];
  loading: boolean;
  error: UiMessage | null;
  load: () => Promise<void>;
}

export function createLibraryState(client: LibraryApi): UseBoundStore<StoreApi<LibraryState>> {
  // Layout and PapersPage both load on mount; overlapping calls share one request.
  let inflight: Promise<void> | null = null;
  return create<LibraryState>((set) => ({
    libraries: [],
    loading: false,
    error: null,
    load: () => {
      if (inflight != null) return inflight;
      set({ loading: true, error: null });
      inflight = client
        .listLibraries()
        .then((result) => applyLibraryList(set, result))
        .catch((error: unknown) => set({ error: readError(error), loading: false }))
        .finally(() => {
          inflight = null;
        });
      return inflight;
    },
  }));
}

export const useLibraryStore = createLibraryState(api);

function applyLibraryList(set: StoreApi<LibraryState>["setState"], result: LibraryListResponse): void {
  set({
    libraries: result.libraries,
    loading: false,
    error: null,
  });
}
