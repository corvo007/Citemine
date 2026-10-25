import { describe, expect, it, vi } from "vitest";
import { createLibraryState } from "@/stores/libraryStore";
import type { LibraryListResponse } from "@/types/api";

describe("library store state", () => {
  it("loads libraries and switches the active library through the API", async () => {
    const initial: LibraryListResponse = {
      currentLibrary: "default",
      libraries: [
        {
          id: "default",
          displayName: "Default",
          description: null,
          isActive: 1,
          origin: "user",
          createdAt: null,
          lastAccessedAt: null,
          zoteroSyncVersion: null,
          zoteroServerId: null,
          paperCount: 2,
        },
        {
          id: "lib-a",
          displayName: "Cancer",
          description: null,
          isActive: 0,
          origin: "user",
          createdAt: null,
          lastAccessedAt: null,
          zoteroSyncVersion: null,
          zoteroServerId: null,
          paperCount: 4,
        },
      ],
    };
    const switched: LibraryListResponse = {
      currentLibrary: "lib-a",
      libraries: [
        {
          id: "default",
          displayName: "Default",
          description: null,
          isActive: 0,
          origin: "user",
          createdAt: null,
          lastAccessedAt: null,
          zoteroSyncVersion: null,
          zoteroServerId: null,
          paperCount: 2,
        },
        {
          id: "lib-a",
          displayName: "Cancer",
          description: null,
          isActive: 1,
          origin: "user",
          createdAt: null,
          lastAccessedAt: null,
          zoteroSyncVersion: null,
          zoteroServerId: null,
          paperCount: 4,
        },
      ],
    };
    const api = {
      listLibraries: vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(switched),
      switchLibrary: vi.fn().mockResolvedValue({ id: "lib-a" }),
    };
    const state = createLibraryState(api);

    await state.getState().load();
    await state.getState().switchTo("lib-a");

    expect(api.listLibraries).toHaveBeenCalledTimes(2);
    expect(api.switchLibrary).toHaveBeenCalledWith("lib-a");
    expect(state.getState().currentLibraryId).toBe("lib-a");
  });
});
