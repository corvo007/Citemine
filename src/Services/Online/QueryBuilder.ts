import type { QueryPlan } from "@/Types/Query";

/** Strip double quotes from a phrase (prevents syntax injection into quoted queries) */
function q(phrase: string): string {
  return phrase.replace(/"/g, "");
}

/**
 * Europe PMC structured query (used by PubMed + bioRxiv providers).
 * Wraps keyphrases in TITLE_ABS:"..." for field-restricted search.
 *
 * Syntax ref: TITLE_ABS:"phrase" AND TITLE_ABS:"phrase2"
 * Docs: https://europepmc.org/searchsyntax
 */
export function buildEuropePmcQuery(plan: QueryPlan): string {
  const phrases = plan.keyphrases.slice(0, 3);
  if (phrases.length === 0) return plan.originalQuestion;
  return phrases.map((kp) => `TITLE_ABS:"${q(kp)}"`).join(" AND ");
}

/**
 * arXiv structured query.
 * First keyphrase → ti:"..." (title match), rest → abs:"..." (abstract match).
 * Multi-word phrases MUST be quoted — arXiv field prefix only binds to the next token.
 *
 * Syntax ref: ti:"phrase" AND abs:"phrase2"
 * Docs: https://info.arxiv.org/help/api/user-manual.html
 */
export function buildArxivQuery(plan: QueryPlan): string {
  const phrases = plan.keyphrases.slice(0, 3);
  if (phrases.length === 0) return plan.originalQuestion;
  return phrases
    .map((kp, i) => {
      const field = i === 0 ? "ti" : "abs";
      return `${field}:"${q(kp)}"`;
    })
    .join(" AND ");
}

/**
 * Google Scholar structured query.
 * Primary keyphrase → intitle:"..." for title precision,
 * extra keywords appended as plain text for recall.
 *
 * Syntax ref: intitle:"phrase" keyword1 keyword2
 * Note: NOT keyword doesn't work in GS — use - (minus) instead.
 * Note: Date filtering is URL param only (as_ylo, as_yhi), not query syntax.
 */
export function buildGoogleScholarQuery(plan: QueryPlan): string {
  const mainPhrase = plan.keyphrases[0];
  if (mainPhrase == null || mainPhrase.length === 0) return plan.originalQuestion;
  const extra = plan.keywords.slice(0, 4).join(" ");
  return `intitle:"${q(mainPhrase)}" ${extra}`.trim();
}
