import type { PaperFullTextFilter, PaperSortBy, PaperSortDir } from "@/Lib/Api/Types";

export interface PaperListFilters {
  libraryId: string | null;
  q: string;
  fullText: PaperFullTextFilter;
  sortBy: PaperSortBy;
  sortDir: PaperSortDir;
  limit: number;
  offset: number;
}

export function buildPaperListParams(filters: PaperListFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.libraryId != null && filters.libraryId.length > 0) params.set("libraryId", filters.libraryId);
  if (filters.q.trim().length > 0) params.set("q", filters.q.trim());
  if (filters.fullText !== "all") params.set("fullText", filters.fullText);
  params.set("sortBy", filters.sortBy);
  params.set("sortDir", filters.sortDir);
  params.set("limit", String(filters.limit));
  params.set("offset", String(filters.offset));
  return params;
}
