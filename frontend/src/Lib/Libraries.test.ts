import { afterEach, describe, expect, it } from "vitest";
import { validTargetLibrary, writePreferredLibraryId } from "@/Lib/Libraries";
import type { LibrarySummary } from "@/Lib/Api/Types";

function library(id: string, createdAt: string): LibrarySummary {
  return {
    id,
    displayName: id,
    description: null,
    origin: "user",
    createdAt,
    lastAccessedAt: null,
    zoteroSyncVersion: null,
    zoteroServerId: null,
    zoteroCollectionKey: null,
    zoteroSyncedAt: null,
    paperCount: 0,
  };
}

const kept = library("lib-kept", "2026-01-01T00:00:00Z");
const deleted = library("lib-deleted", "2026-02-01T00:00:00Z");

describe("validTargetLibrary", () => {
  afterEach(() => localStorage.clear());

  it("keeps a target that still exists", () => {
    expect(validTargetLibrary([kept, deleted], "lib-deleted")).toBe("lib-deleted");
  });

  it("falls back to an existing library once the target and the remembered choice are deleted", () => {
    writePreferredLibraryId("lib-deleted");
    expect(validTargetLibrary([kept], "lib-deleted")).toBe("lib-kept");
  });

  it("does not clear a choice while the list is not loaded yet", () => {
    expect(validTargetLibrary([], "lib-deleted")).toBe("lib-deleted");
  });
});
