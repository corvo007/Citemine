import { useCallback, useState } from "react";
import type { QueryKind } from "@/Lib/Api/Types";

export type HistoryKind = QueryKind | "all";
const STORAGE_KEY = "citemine.historyKind";

function readKind(): HistoryKind {
  const saved = localStorage.getItem(STORAGE_KEY);
  return saved === "quick" || saved === "deep_research" ? saved : "all";
}

/** Which kind of answers the sidebar lists, remembered across reloads. */
export function useHistoryKind() {
  const [kind, setKind] = useState<HistoryKind>(readKind);
  const choose = useCallback((next: HistoryKind) => {
    setKind(next);
    if (next === "all") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  }, []);
  return [kind, choose] as const;
}
