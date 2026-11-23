import { DATABASE_SOURCES, databaseSourceSchema, type DatabaseSource } from "@/Types/Database";

export interface RequestedDomainEvidence {
  clinicalTrials: boolean;
  fdaLabel: boolean;
  faers: boolean;
  /** Database sources named in the question. Each must at least be queried during the run. */
  databases: DatabaseSource[];
}

/**
 * Detect source roles that the user explicitly named in the research question.
 *
 * This is intentionally narrow: it does not infer that every clinical question needs every
 * domain source. It only turns an explicit source request into a binary coverage obligation.
 */
export function detectRequestedDomainEvidence(question: string): RequestedDomainEvidence {
  return {
    clinicalTrials: /clinicaltrials\.gov|ct\.gov|clinical trial registry|registered trials?/iu.test(question),
    fdaLabel:
      /(?:FDA|regulatory)\s+(?:drug\s+)?label(?:ing)?|structured product label|prescribing information|\bSPL\b|FDA\s*(?:药品)?(?:说明书|标签)/iu.test(
        question,
      ),
    faers: /\bFAERS\b|FDA adverse event reporting system|spontaneous(?: adverse[- ]event)? reports?/iu.test(question),
    databases: databaseSourceSchema.options.filter((source) => DATABASE_SOURCES[source].mentionPattern.test(question)),
  };
}
