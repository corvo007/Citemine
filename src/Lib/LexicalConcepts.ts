import { MAX_CONCEPT_ALTERNATIVES, type QueryPlan } from "@/Types/Query";

/** Lexical concept groups: OR within a group (equivalent terms), AND between groups. */
export type ConceptGroups = string[][];

const MAX_GROUPS = 3;

/** Strip quotes/backslashes so a term cannot inject syntax into a quoted phrase. */
export function cleanConceptTerm(term: string): string {
  return term.replace(/["\\]/g, "").replace(/\s+/g, " ").trim();
}

function cleanGroups(groups: string[][], maxAlternatives: number): ConceptGroups {
  return groups
    .slice(0, MAX_GROUPS)
    .map((group) => [...new Set(group.map(cleanConceptTerm).filter(Boolean))].slice(0, maxAlternatives))
    .filter((group) => group.length > 0);
}

/** English concept groups for external search APIs; empty when the plan has none. */
export function englishConceptGroups(plan: QueryPlan): ConceptGroups {
  return cleanGroups(plan.retrievalConcepts ?? [], MAX_CONCEPT_ALTERNATIVES);
}

/**
 * Concept groups for the local multilingual index. Each group also accepts its aligned
 * source-language terms, so a concept matches in either language. Hand-written plans
 * without concepts treat every core entity as its own required group.
 */
export function localConceptGroups(plan: QueryPlan): ConceptGroups {
  const english = plan.retrievalConcepts ?? [];
  if (english.length === 0)
    return cleanGroups(
      (plan.coreEntities ?? []).map((entity) => [entity]),
      1,
    );
  const native = plan.nativeRetrievalConcepts ?? [];
  return cleanGroups(
    english.map((group, i) => [...group, ...(native[i] ?? [])]),
    MAX_CONCEPT_ALTERNATIVES * 2,
  );
}

/**
 * Whether nothing but punctuation and spacing is left of `label` once every concept term is taken out of it.
 * Compares as the client's concept marks do (frontend `Pages/Search/Concepts.ts`): case, width and
 * compatibility forms, the kind of dash, invisible break hints and whitespace runs are ignored.
 */
export function onlyConceptTerms(label: string, groups: ConceptGroups): boolean {
  const fold = (text: string) =>
    text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[‐-―−⸺⸻]/gu, "-")
      .replace(/[­​-‍⁠﻿]/gu, "")
      .replace(/\s+/gu, " ");
  const terms = groups
    .flat()
    .map(fold)
    .filter((term) => term.trim().length > 0)
    .sort((a, b) => b.length - a.length);
  const rest = terms.reduce((text, term) => text.split(term).join(" "), fold(label));
  return !/[\p{L}\p{N}]/u.test(rest);
}

/** Strict → relaxed: groups are ordered by importance, so the trailing group is dropped first. */
export function relaxationLadder(groups: ConceptGroups): ConceptGroups[] {
  return groups.map((_, i) => groups.slice(0, groups.length - i));
}

/** FTS5 phrase syntax: each term is a quoted phrase, OR within a group, AND between groups. */
export function ftsConceptClause(groups: ConceptGroups): string {
  return groups.map((group) => `(${group.map((term) => `"${term.replace(/"/g, '""')}"`).join(" OR ")})`).join(" AND ");
}
