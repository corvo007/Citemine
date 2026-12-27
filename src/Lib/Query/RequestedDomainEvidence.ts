import { listActiveDatabaseSourceInfos, type DatabaseSource } from "@/Types/Database";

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
    clinicalTrials:
      /\bclinicaltrials\.gov\b|\bct\.gov\b|\bclinical trial registry\b|(?<![\w-])registered trials?\b/iu.test(question),
    fdaLabel:
      /\b(?:FDA|regulatory)\s+(?:drug\s+)?label(?:ing)?\b|\bstructured product label\b|\bprescribing information\b|\bFDA\s*(?:药品)?(?:说明书|标签)/iu.test(
        question,
      ) || /\bSPL\b/u.test(question),
    faers:
      /\bFAERS\b|\bFDA adverse event reporting system\b|(?<![\w-])spontaneous(?: adverse[- ]event)? reports?\b/iu.test(
        question,
      ),
    databases: listActiveDatabaseSourceInfos()
      .filter(({ info }) => info.mentionPattern.test(question))
      .map(({ source }) => source),
  };
}
