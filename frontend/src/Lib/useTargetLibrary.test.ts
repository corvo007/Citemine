import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { LibrarySummary } from "@/Lib/Api/Types";
import { useTargetLibrary } from "./useTargetLibrary";

const library = (id: string): LibrarySummary => ({
  id,
  displayName: id,
  description: null,
  origin: "user",
  createdAt: null,
  lastAccessedAt: null,
  zoteroSyncVersion: null,
  zoteroServerId: null,
  zoteroCollectionKey: null,
  zoteroSyncedAt: null,
  paperCount: 0,
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("picks the default when libraries load", () => {
  const { result, rerender } = renderHook(({ libraries }) => useTargetLibrary(libraries), {
    initialProps: { libraries: [] as LibrarySummary[] },
  });

  rerender({ libraries: [library("default")] });

  expect(result.current[0]).toBe("default");
});

it("keeps a user-chosen target while it exists", () => {
  const libraries = [library("default"), library("chosen")];
  const { result, rerender } = renderHook(({ currentLibraries }) => useTargetLibrary(currentLibraries), {
    initialProps: { currentLibraries: libraries },
  });

  act(() => result.current[1]("chosen"));
  rerender({ currentLibraries: libraries });

  expect(result.current[0]).toBe("chosen");
});

it("falls back after the chosen target is removed, even when it is preferred", () => {
  const libraries = [library("default"), library("chosen")];
  const { result, rerender } = renderHook(({ currentLibraries }) => useTargetLibrary(currentLibraries), {
    initialProps: { currentLibraries: libraries },
  });

  act(() => result.current[1]("chosen"));
  rerender({ currentLibraries: libraries });
  localStorage.setItem("citemine.preferredLibraryId", "chosen");
  rerender({ currentLibraries: [library("default")] });

  expect(result.current[0]).toBe("default");
});

it("stays null while libraries are empty", () => {
  const { result } = renderHook(() => useTargetLibrary([]));

  expect(result.current[0]).toBeNull();
});
