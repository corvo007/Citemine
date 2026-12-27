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

const twoDigits = (value: number): string => String(value).padStart(2, "0");

/** A run's local date as MM-DD, so two runs of one question tell apart; with the time when one day holds both. */
function runDate(createdAt: string | null, withTime: boolean): string | null {
  if (createdAt == null) return null;
  const time = parseServerTime(createdAt);
  if (!Number.isFinite(time)) return null;
  const date = new Date(time);
  const day = `${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
  return withTime ? `${day} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}` : day;
}

/** A Deep Research library is named after its question; as a tag it reads "DR · MM-DD · question". */
export function libraryShortName(library: LibrarySummary, withTime = false): string {
  if (!isDeepResearchLibrary(library)) return library.displayName;
  const question = library.displayName.replace(DR_PREFIX, "");
  const date = runDate(library.createdAt, withTime);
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

/** id → short name, for tags on rows and recent queries; runs of one question on one day also show their time. */
export function libraryNameMap(libraries: readonly LibrarySummary[]): Map<string, string> {
  const names = libraries.map((library) => libraryShortName(library));
  const uses = new Map<string, number>();
  for (const name of names) uses.set(name, (uses.get(name) ?? 0) + 1);
  return new Map(
    libraries.map((library, index) => {
      const name = names[index] ?? library.displayName;
      const shared = isDeepResearchLibrary(library) && (uses.get(name) ?? 0) > 1;
      return [library.id, shared ? libraryShortName(library, true) : name];
    }),
  );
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

/** A chosen target while it still exists; once it is deleted (here or elsewhere), the default again. */
export function validTargetLibrary(libraries: readonly LibrarySummary[], current: string | null): string | null {
  // An empty list is also the not-yet-loaded one, so it never clears a choice.
  if (libraries.length === 0) return current;
  if (current != null && libraries.some((library) => library.id === current)) return current;
  return defaultTargetLibrary(libraries);
}
