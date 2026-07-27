export interface RequestedDomainEvidence {
  clinicalTrials: boolean;
  fdaLabel: boolean;
  faers: boolean;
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
      /(?:FDA|regulatory)\s+(?:drug\s+)?label(?:ing)?|structured product label|prescribing information|\bSPL\b/iu.test(
        question,
      ),
    faers: /\bFAERS\b|FDA adverse event reporting system|spontaneous(?: adverse[- ]event)? reports?/iu.test(question),
  };
}
