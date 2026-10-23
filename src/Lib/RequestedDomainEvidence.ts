import { databaseSourceSchema, type DatabaseSource } from "@/Types/Database";

export interface RequestedDomainEvidence {
  clinicalTrials: boolean;
  fdaLabel: boolean;
  faers: boolean;
  /** Database sources named in the question. Each must at least be queried during the run. */
  databases: DatabaseSource[];
}

// Source names as users write them. Acronyms that are also common words or other abbreviations
// (HPA axis, GEO alone) require the full name or a database-specific context.
const DATABASE_SOURCE_NAME_PATTERNS: Record<DatabaseSource, RegExp> = {
  jrct: /\bjRCT\b|Japan Registry of Clinical Trials/iu,
  pmda: /\bPMDA\b|Pharmaceuticals and Medical Devices Agency/u,
  uniprot: /\bUniProt(?:KB)?\b/iu,
  hpa: /Human Protein Atlas|proteinatlas\.org/iu,
  pubchem: /\bPubChem\b/iu,
  chembl: /\bChEMBL\b/iu,
  reactome: /\bReactome\b/iu,
  geo: /Gene Expression Omnibus|\bGEO\s*(?:database|datasets?|series|accessions?|数据库|数据集)|\bGSE\d{3,}\b/iu,
  opentargets: /\bOpen\s?Targets\b/iu,
  ctis: /\bCTIS\b|Clinical Trials Information System/u,
  euctr: /\bEUCTR\b|EU Clinical Trials Register|clinicaltrialsregister\.eu|\bEudraCT\b/iu,
  drugsfda: /Drugs@FDA|Drugs at FDA/iu,
  ema: /\bEMA\b|European Medicines Agency|\bEPAR\b/u,
  eu_union: /Union Register|Community Register|欧盟上市(?:登记|注册)/iu,
};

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
    databases: databaseSourceSchema.options.filter((source) => DATABASE_SOURCE_NAME_PATTERNS[source].test(question)),
  };
}
