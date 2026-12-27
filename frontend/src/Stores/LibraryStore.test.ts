import { describe, expect, it, vi } from "vitest";
import { createLibraryState } from "@/Stores/LibraryStore";
import type { LibraryListResponse } from "@/Lib/Api/Types";

describe("library store state", () => {
  it("loads the libraries once for overlapping callers", async () => {
    const list: LibraryListResponse = {
      libraries: [
        {
          id: "default",
          displayName: "Default",
          description: null,
          origin: "user",
          createdAt: null,
          lastAccessedAt: null,
          zoteroSyncVersion: null,
          zoteroServerId: null,
          zoteroCollectionKey: null,
          zoteroSyncedAt: null,
          paperCount: 2,
        },
      ],
    };
    const api = { listLibraries: vi.fn().mockResolvedValue(list) };
    const state = createLibraryState(api);

    await Promise.all([state.getState().load(), state.getState().load()]);

    expect(api.listLibraries).toHaveBeenCalledTimes(1);
    expect(state.getState().libraries.map((library) => library.id)).toEqual(["default"]);
  });
});
