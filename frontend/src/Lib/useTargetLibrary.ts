import { useEffect, useState } from "react";
import { defaultTargetLibrary } from "@/Lib/Libraries";
import type { LibrarySummary } from "@/Lib/Api/Types";

/** The target follows loaded libraries, so a deleted or missing target falls back to the default. */
export function useTargetLibrary(
  libraries: readonly LibrarySummary[],
): [string | null, (id: string | null) => void] {
  const [targetLibraryId, setTargetLibraryId] = useState<string | null>(null);

  useEffect(() => {
    if (
      libraries.length > 0 &&
      (targetLibraryId == null || !libraries.some((library) => library.id === targetLibraryId))
    ) {
      setTargetLibraryId(defaultTargetLibrary(libraries));
    }
  }, [libraries, targetLibraryId]);

  return [targetLibraryId, setTargetLibraryId];
}
