/**
 * Domain-aware provider routing.
 *
 * Filters search providers based on query domain relevance.
 * Every search provider in the settings schema is included unless its weight below gates it out.
 * Domain-specific providers (PubMed, arXiv, bioRxiv) are gated by a relevance threshold.
 *
 * The weight matrix is based on actual provider coverage verified 2026-04-09:
 * - PubMed: biomedical + chemistry + pharmacology + life sciences
 * - arXiv: CS, physics, math, statistics, economics, EE, q-bio
 * - bioRxiv: biology preprints only
 */

import type { QueryDomain } from "@/Types/Query";
import { searchProviderSchema, type SearchProviderConfig } from "@/Types/ProviderSettings";

const DOMAIN_GATE_THRESHOLD = 0.3;

/**
 * Relevance weights for domain-specific providers.
 * Providers NOT listed here default to 1.0 (always included).
 */
const DOMAIN_WEIGHTS: Record<QueryDomain, Partial<Record<SearchProviderConfig["provider"], number>>> = {
  biomedical: { pubmed: 1.0, biorxiv: 0.5, arxiv: 0.1 },
  life_sciences: { pubmed: 0.8, biorxiv: 1.0, arxiv: 0.2 },
  chemistry: { pubmed: 0.7, biorxiv: 0.3, arxiv: 0.1 },
  physics: { pubmed: 0.1, biorxiv: 0.0, arxiv: 1.0 },
  cs_math: { pubmed: 0.0, biorxiv: 0.0, arxiv: 1.0 },
  engineering: { pubmed: 0.2, biorxiv: 0.0, arxiv: 0.5 },
  social_humanities: { pubmed: 0.2, biorxiv: 0.0, arxiv: 0.1 },
  interdisciplinary: { pubmed: 0.5, biorxiv: 0.3, arxiv: 0.5 },
};

/** Convert a query domain to a whitelist of relevant search provider names. */
export function domainToSources(domain: QueryDomain | undefined): string[] | undefined {
  if (domain == null) return undefined;
  const weights = DOMAIN_WEIGHTS[domain];
  return searchProviderSchema.options
    .map((option) => option.shape.provider.value)
    .filter((p) => (weights[p] ?? 1.0) >= DOMAIN_GATE_THRESHOLD);
}
