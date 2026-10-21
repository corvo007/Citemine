import type { QueryPlan } from "@/Types/Query";
import { cleanConceptTerm, englishConceptGroups, relaxationLadder, type ConceptGroups } from "@/Lib/LexicalConcepts";

/** One relaxation step bounds the extra sequential request a zero-hit query costs. */
const MAX_STRUCTURED_ATTEMPTS = 2;

function conjunction(groups: ConceptGroups, term: (value: string) => string): string {
  return groups.map((group) => `(${group.map(term).join(" OR ")})`).join(" AND ");
}

/**
 * Strict → relaxed structured queries. Concepts compile to AND of OR groups; the trailing
 * (least essential) group is dropped when the strict query returns nothing. Keyphrases
 * from older/agent plans are alternative routes joined by OR.
 */
function structuredQueries(plan: QueryPlan, term: (value: string) => string): string[] {
  const groups = englishConceptGroups(plan);
  if (groups.length > 0) {
    return relaxationLadder(groups)
      .slice(0, MAX_STRUCTURED_ATTEMPTS)
      .map((ladder) => conjunction(ladder, term));
  }
  const phrases = [...new Set(plan.keyphrases.slice(0, 3).map(cleanConceptTerm).filter(Boolean))];
  return [phrases.length > 0 ? phrases.map(term).join(" OR ") : plan.originalQuestion];
}

/**
 * Europe PMC structured queries (used by PubMed + bioRxiv providers).
 * OR within a concept, AND between concepts; search either title or abstract.
 *
 * Syntax ref: TITLE_ABS:"phrase" AND TITLE_ABS:"phrase2"
 * Docs: https://europepmc.org/searchsyntax
 */
export function buildEuropePmcQueries(plan: QueryPlan): string[] {
  return structuredQueries(plan, (term) => `TITLE_ABS:"${term}"`);
}

/**
 * arXiv structured queries.
 * Each concept can occur in title OR abstract; no arbitrary title-only requirement.
 * Multi-word phrases MUST be quoted — arXiv field prefix only binds to the next token.
 *
 * Syntax ref: (ti:"phrase" OR abs:"phrase") AND (ti:"phrase2" OR abs:"phrase2")
 * Docs: https://info.arxiv.org/help/api/user-manual.html
 */
export function buildArxivQueries(plan: QueryPlan): string[] {
  return structuredQueries(plan, (term) => `(ti:"${term}" OR abs:"${term}")`);
}

/**
 * Google Scholar structured queries.
 * Preserve concept alternatives without requiring every synonym or title matches.
 *
 * Syntax ref: ("term" OR "synonym") "second concept"
 * Note: NOT keyword doesn't work in GS — use - (minus) instead.
 * Note: Date filtering is URL param only (as_ylo, as_yhi), not query syntax.
 */
export function buildGoogleScholarQueries(plan: QueryPlan): string[] {
  const groups = englishConceptGroups(plan);
  if (groups.length > 0) {
    return relaxationLadder(groups)
      .slice(0, MAX_STRUCTURED_ATTEMPTS)
      .map((ladder) => ladder.map((group) => `(${group.map((term) => `"${term}"`).join(" OR ")})`).join(" "));
  }
  return [plan.rewrites[0] ?? plan.originalQuestion];
}
