import type { QueryPlan } from "@/Types/Query";

/** Strip double quotes from a phrase (prevents syntax injection into quoted queries) */
function q(phrase: string): string {
  return phrase.replace(/["\\]/g, "").replace(/\s+/g, " ").trim();
}

/** Concepts are independent constraints; keyphrases from older/agent plans are alternative routes. */
function conceptGroups(plan: QueryPlan): string[][] {
  return (plan.retrievalConcepts ?? [])
    .slice(0, 3)
    .map((group) => [...new Set(group.map(q).filter(Boolean))].slice(0, 4))
    .filter((group) => group.length > 0);
}

function structuredQuery(plan: QueryPlan, term: (value: string) => string): string {
  const groups = conceptGroups(plan);
  if (groups.length > 0) {
    return groups.map((group) => `(${group.map(term).join(" OR ")})`).join(" AND ");
  }
  const phrases = [...new Set(plan.keyphrases.slice(0, 3).map(q).filter(Boolean))];
  return phrases.length > 0 ? phrases.map(term).join(" OR ") : plan.originalQuestion;
}

/**
 * Europe PMC structured query (used by PubMed + bioRxiv providers).
 * OR within a concept, AND between concepts; search either title or abstract.
 *
 * Syntax ref: TITLE_ABS:"phrase" AND TITLE_ABS:"phrase2"
 * Docs: https://europepmc.org/searchsyntax
 */
export function buildEuropePmcQuery(plan: QueryPlan): string {
  return structuredQuery(plan, (term) => `TITLE_ABS:"${term}"`);
}

/**
 * arXiv structured query.
 * Each concept can occur in title OR abstract; no arbitrary title-only requirement.
 * Multi-word phrases MUST be quoted — arXiv field prefix only binds to the next token.
 *
 * Syntax ref: (ti:"phrase" OR abs:"phrase") AND (ti:"phrase2" OR abs:"phrase2")
 * Docs: https://info.arxiv.org/help/api/user-manual.html
 */
export function buildArxivQuery(plan: QueryPlan): string {
  return structuredQuery(plan, (term) => `(ti:"${term}" OR abs:"${term}")`);
}

/**
 * Google Scholar structured query.
 * Preserve concept alternatives without requiring every synonym or title matches.
 *
 * Syntax ref: ("term" OR "synonym") "second concept"
 * Note: NOT keyword doesn't work in GS — use - (minus) instead.
 * Note: Date filtering is URL param only (as_ylo, as_yhi), not query syntax.
 */
export function buildGoogleScholarQuery(plan: QueryPlan): string {
  const groups = conceptGroups(plan);
  if (groups.length > 0) {
    return groups.map((group) => `(${group.map((term) => `"${term}"`).join(" OR ")})`).join(" ");
  }
  return plan.rewrites[0] ?? plan.originalQuestion;
}
