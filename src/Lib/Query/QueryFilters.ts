/** Merging the user's query filters with the planner's suggested ones: the stricter bound wins. Pure. */

import type { QueryFilters } from "@/Types/Query";
import { queryFiltersSchema } from "@/Types/Query";

/** Merge user-specified filters with planner-suggested filters. Stricter value wins. */
export function mergeFilters(
  user: QueryFilters | undefined,
  suggested: QueryFilters | undefined,
): QueryFilters | undefined {
  if (suggested === undefined) return user;
  if (user === undefined) return suggested;

  return queryFiltersSchema.parse({
    minYear: max(user.minYear, suggested.minYear),
    maxYear: min(user.maxYear, suggested.maxYear),
    minCitationCount: max(user.minCitationCount, suggested.minCitationCount),
    minSourceQuality: min(user.minSourceQuality, suggested.minSourceQuality), // lower tier = stricter
    minImpactFactor: max(user.minImpactFactor, suggested.minImpactFactor),
    maxSciQuartile: stricterQuartile(user.maxSciQuartile, suggested.maxSciQuartile),
    excludeWarned: user.excludeWarned === true || suggested.excludeWarned === true,
    excludeRetracted: user.excludeRetracted === true || suggested.excludeRetracted === true,
    includePaperTypes: user.includePaperTypes ?? suggested.includePaperTypes,
    excludePaperTypes: unionArrays(user.excludePaperTypes, suggested.excludePaperTypes),
    languages: user.languages ?? suggested.languages,
  });
}

function unionArrays(a: string[] | undefined, b: string[] | undefined): string[] | undefined {
  if (a == null) return b;
  if (b == null) return a;
  return [...new Set([...a, ...b])];
}

export function max(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

function min(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

function stricterQuartile(
  a: "Q1" | "Q2" | "Q3" | "Q4" | undefined,
  b: "Q1" | "Q2" | "Q3" | "Q4" | undefined,
): "Q1" | "Q2" | "Q3" | "Q4" | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return a <= b ? a : b; // "Q1" < "Q2" lexically, and stricter
}
