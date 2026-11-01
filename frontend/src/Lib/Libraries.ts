import type { LibrarySummary } from "@/Lib/Api/Types";
import { parseServerTime } from "@/Lib/Time";

/**
 * Libraries are tags on a global paper set. Only the user's own libraries are offered for choosing;
 * the sets Deep Research runs collect stay tags on their papers, named by run date and question.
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

/** A run's local date as MM-DD, so two runs of one question tell apart. */
function runDate(createdAt: string | null): string | null {
  if (createdAt == null) return null;
  const time = parseServerTime(createdAt);
  if (!Number.isFinite(time)) return null;
  const date = new Date(time);
  return `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** A Deep Research library is named after its question; as a tag it reads "DR · MM-DD · question". */
export function libraryShortName(library: LibrarySummary): string {
  if (!isDeepResearchLibrary(library)) return library.displayName;
  const question = library.displayName.replace(DR_PREFIX, "");
  const date = runDate(library.createdAt);
  return date != null ? `DR · ${date} · ${question}` : `DR · ${question}`;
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

/** Where new papers go unless the user picks: the remembered user library, else the most recent one. */
export function defaultTargetLibrary(libraries: readonly LibrarySummary[]): string | null {
  const { user } = groupLibraries(libraries);
  const preferred = readPreferredLibraryId();
  if (preferred != null && user.some((library) => library.id === preferred)) return preferred;
  return user[0]?.id ?? null;
}
