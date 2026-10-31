import type { LibrarySummary } from "@/Lib/Api/Types";

/**
 * Libraries are tags on a global paper set. The user's own libraries are the ones worth choosing
 * from; the sets Deep Research runs collect are kept apart and listed after them.
 */
export interface LibraryGroups {
  user: LibrarySummary[];
  deepResearch: LibrarySummary[];
}

const DR_PREFIX = /^DR:\s*/u;
const PREFERRED_KEY = "citemine.preferredLibraryId";

export function isDeepResearchLibrary(library: LibrarySummary): boolean {
  return library.origin === "deep_research";
}

/** A Deep Research library is named after its question; the prefix adds nothing once grouped. */
export function libraryShortName(library: LibrarySummary): string {
  return isDeepResearchLibrary(library) ? library.displayName.replace(DR_PREFIX, "") : library.displayName;
}

const byRecent = (a: LibrarySummary, b: LibrarySummary): number =>
  (b.lastAccessedAt ?? b.createdAt ?? "").localeCompare(a.lastAccessedAt ?? a.createdAt ?? "") ||
  a.displayName.localeCompare(b.displayName);

export function groupLibraries(libraries: readonly LibrarySummary[]): LibraryGroups {
  const user = libraries.filter((library) => !isDeepResearchLibrary(library)).sort(byRecent);
  const deepResearch = libraries.filter(isDeepResearchLibrary).sort(byRecent);
  return { user, deepResearch };
}

/** id → short name, for tags on rows and recent queries. */
export function libraryNameMap(libraries: readonly LibrarySummary[]): Map<string, string> {
  return new Map(libraries.map((library) => [library.id, libraryShortName(library)]));
}

/** A chosen library's short name: `allLabel` for every library (null), the bare id while unloaded. */
export function libraryLabel(libraries: readonly LibrarySummary[], id: string | null, allLabel: string): string {
  if (id == null) return allLabel;
  const library = libraries.find((item) => item.id === id);
  return library != null ? libraryShortName(library) : id;
}

/** The library last chosen as an upload or ingest target, remembered per browser. */
export function readPreferredLibraryId(): string | null {
  try {
    return localStorage.getItem(PREFERRED_KEY);
  } catch {
    return null;
  }
}

export function writePreferredLibraryId(id: string): void {
  try {
    localStorage.setItem(PREFERRED_KEY, id);
  } catch {
    /* private window or blocked storage: the choice just is not remembered */
  }
}

/** Where new papers go unless the user picks: the remembered library, else the most recent user library. */
export function defaultTargetLibrary(libraries: readonly LibrarySummary[]): string | null {
  const preferred = readPreferredLibraryId();
  if (preferred != null && libraries.some((library) => library.id === preferred)) return preferred;
  const { user, deepResearch } = groupLibraries(libraries);
  return user[0]?.id ?? deepResearch[0]?.id ?? null;
}
