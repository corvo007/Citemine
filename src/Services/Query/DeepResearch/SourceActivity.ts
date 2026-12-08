import type { z } from "zod";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { DATABASE_SOURCES, databaseSourceSchema, type DatabaseSource } from "@/Types/Database";
import type { DrEvidenceItem } from "@/Types/DeepResearch";
import type { paperSearchEntrySchema, sourceActivityEntrySchema } from "@/Types/DrCheckpoints";
import { extractCanonicalCitationIds } from "@/Lib/Report/CitationRepair";
import { detectRequestedDomainEvidence, type RequestedDomainEvidence } from "@/Lib/Query/RequestedDomainEvidence";
import type { ProviderSearchOutcome } from "@/Services/Online/CandidateSearch";

export type SourceActivityEntry = z.infer<typeof sourceActivityEntrySchema>;
export type ActivitySource = SourceActivityEntry["source"];
/** Literature search providers queried through search_online. */
export type PaperSearchEntry = z.infer<typeof paperSearchEntrySchema>;

const PAPER_PROVIDER_NAMES: Record<string, string> = {
  pubmed: "PubMed",
  openalex: "OpenAlex",
  crossref: "Crossref",
  semantic_scholar: "Semantic Scholar",
  semantic_scholar_internal: "Semantic Scholar (internal API)",
  arxiv: "arXiv",
  biorxiv: "bioRxiv",
  core: "CORE",
};

const DEDICATED_SOURCE_NAMES: Record<Exclude<ActivitySource, DatabaseSource>, string> = {
  clinicaltrials_gov: "ClinicalTrials.gov",
  fda_label: "FDA drug labels (openFDA and DailyMed SPL)",
  faers: "FAERS (openFDA)",
};
function isDatabaseSource(source: ActivitySource): source is DatabaseSource {
  return databaseSourceSchema.safeParse(source).success;
}
function sourceName(source: ActivitySource): string {
  return isDatabaseSource(source) ? DATABASE_SOURCES[source].displayName : DEDICATED_SOURCE_NAMES[source];
}

/**
 * Live upstream requests made by one DR run, recorded where the requests are issued.
 *
 * Statements about the process ("EMA was searched", "Drugs@FDA was not available") must match
 * what the run did. The model's memory of earlier steps, or a review written before revision, is
 * not a record of that. Run-cache hits are not counted again.
 */
export class SourceActivityLog {
  private readonly entries = new Map<ActivitySource, SourceActivityEntry>();
  private readonly paperSearches = new Map<string, PaperSearchEntry>();

  async run<R>(
    source: ActivitySource,
    kind: "search" | "read",
    request: () => Promise<R>,
    isEmpty: (result: R) => boolean,
  ): Promise<R> {
    const entry = this.entries.get(source) ?? {
      source,
      searches: 0,
      emptySearches: 0,
      failedSearches: 0,
      reads: 0,
      emptyReads: 0,
      failedReads: 0,
    };
    this.entries.set(source, entry);
    if (kind === "search") entry.searches++;
    else entry.reads++;
    try {
      const result = await request();
      if (isEmpty(result)) {
        if (kind === "search") entry.emptySearches++;
        else entry.emptyReads++;
      }
      return result;
    } catch (error) {
      // A cancelled request, or one the provider rejects before contacting the source (a PMDA
      // keyword search where a product URL is required), is not activity at that source.
      if ((error instanceof Error && error.name === "AbortError") || error instanceof BadRequestError) {
        if (kind === "search") entry.searches--;
        else entry.reads--;
      } else if (kind === "search") entry.failedSearches++;
      else entry.failedReads++;
      throw error;
    }
  }

  /** Same request function, recorded as one live query per call. */
  wrap<A extends unknown[], R>(
    source: ActivitySource,
    kind: "search" | "read",
    request: (...args: A) => Promise<R>,
    isEmpty: (result: R) => boolean,
  ): (...args: A) => Promise<R> {
    return (...args) => this.run(source, kind, () => request(...args), isEmpty);
  }

  list(): SourceActivityEntry[] {
    return [...this.entries.values()].map((entry) => ({ ...entry }));
  }

  /** One provider's outcome for one live search_online call; query-cache hits are not recorded. */
  recordPaperSearch(provider: string, outcome: ProviderSearchOutcome): void {
    const entry = this.paperSearches.get(provider) ?? { provider, searches: 0, emptySearches: 0, failedSearches: 0 };
    this.paperSearches.set(provider, entry);
    entry.searches++;
    if ("error" in outcome) {
      entry.failedSearches++;
      entry.lastError = outcome.error.slice(0, 160);
    } else if (outcome.results === 0) {
      entry.emptySearches++;
    }
  }

  listPaperSearches(): PaperSearchEntry[] {
    return [...this.paperSearches.values()].map((entry) => ({ ...entry }));
  }

  /** Continue a resumed run's ledger from its checkpoint, so earlier queries still count. */
  restore(entries: SourceActivityEntry[], paperSearches: PaperSearchEntry[]): void {
    for (const entry of entries) this.entries.set(entry.source, { ...entry });
    for (const entry of paperSearches) this.paperSearches.set(entry.provider, { ...entry });
  }
}

function evidenceSource(item: DrEvidenceItem): ActivitySource | null {
  switch (item.kind) {
    case "clinical_trial":
      return "clinicaltrials_gov";
    case "fda_label":
      return "fda_label";
    case "fda_safety":
      return "faers";
    case "database_record":
      return item.snapshot.source;
    case "paper_chunk":
      return null;
  }
}

/** Sources the question names explicitly, in activity-log keys. */
function requestedActivitySources(requested: RequestedDomainEvidence): ActivitySource[] {
  return [
    ...(requested.clinicalTrials ? (["clinicaltrials_gov"] as const) : []),
    ...(requested.fdaLabel ? (["fda_label"] as const) : []),
    ...(requested.faers ? (["faers"] as const) : []),
    ...requested.databases,
  ];
}

export interface DomainSourceScope {
  /** Any domain source (clinical/regulatory or scientific database) is requested or held in evidence. */
  any: boolean;
  /** Trial registries (ClinicalTrials.gov, CTIS, EUCTR, jRCT) or drug regulators (FDA SPL, FAERS, Drugs@FDA, EMA, EU Union Register, PMDA). */
  clinicalRegulatory: boolean;
  /** Scientific bio/chem/omics databases (UniProt, HPA, PubChem, ChEMBL, Reactome, GEO, Open Targets). */
  scientificDatabase: boolean;
  /** Any source accessed via search_database / get_database_record. */
  databaseTool: boolean;
}

export const NO_DOMAIN_SOURCES: DomainSourceScope = {
  any: false,
  clinicalRegulatory: false,
  scientificDatabase: false,
  databaseTool: false,
};

export function mergeDomainSourceScopes(a: DomainSourceScope, b: DomainSourceScope): DomainSourceScope {
  return {
    any: a.any || b.any,
    clinicalRegulatory: a.clinicalRegulatory || b.clinicalRegulatory,
    scientificDatabase: a.scientificDatabase || b.scientificDatabase,
    databaseTool: a.databaseTool || b.databaseTool,
  };
}

/**
 * Which domain rule layers a role needs: determined from sources explicitly named in the
 * question and records already held in the run's evidence registry.
 */
export function domainSourcesInPlay(
  question: string,
  evidenceRegistry: ReadonlyMap<string, DrEvidenceItem>,
): DomainSourceScope {
  const active = new Set<ActivitySource>(requestedActivitySources(detectRequestedDomainEvidence(question)));
  for (const item of evidenceRegistry.values()) {
    const source = evidenceSource(item);
    if (source != null) active.add(source);
  }
  if (active.size === 0) return NO_DOMAIN_SOURCES;
  const sources = [...active];
  const clinicalRegulatory = sources.some((s) =>
    isDatabaseSource(s) ? DATABASE_SOURCES[s].category === "clinical_regulatory" : true,
  );
  const scientificDatabase = sources.some((s) => isDatabaseSource(s) && DATABASE_SOURCES[s].category === "scientific");
  const databaseTool = sources.some(isDatabaseSource);
  return {
    any: clinicalRegulatory || scientificDatabase,
    clinicalRegulatory,
    scientificDatabase,
    databaseTool,
  };
}

function plural(count: number, noun: string): string {
  if (count === 1) return `${count} ${noun}`;
  return `${count} ${/(?:s|sh|ch|x)$/u.test(noun) ? `${noun}es` : `${noun}s`}`;
}

/**
 * Reader-facing record of which external sources this run queried, read and cited. Sources the
 * question names explicitly are always listed, including when they were never queried.
 */
export function formatSourceActivity(
  question: string,
  activity: SourceActivityEntry[],
  evidenceRegistry: Map<string, DrEvidenceItem>,
  citedText: string,
  paperSearches: PaperSearchEntry[] = [],
  options?: { audience?: "audit" | "reader" },
): string {
  const audience = options?.audience ?? "audit";
  const requestedSources = requestedActivitySources(detectRequestedDomainEvidence(question));
  const cited = new Map<ActivitySource, Set<string>>();
  for (const canonicalId of extractCanonicalCitationIds(citedText)) {
    const item = evidenceRegistry.get(canonicalId);
    const source = item == null ? null : evidenceSource(item);
    if (source == null) continue;
    cited.set(source, (cited.get(source) ?? new Set()).add(canonicalId));
  }
  const bySource = new Map(activity.map((entry) => [entry.source, entry]));
  const sources = [...new Set<ActivitySource>([...requestedSources, ...bySource.keys(), ...cited.keys()])];
  let paperLines: string[];
  if (audience === "reader") {
    const hitProviders = paperSearches
      .filter((e) => e.searches - e.emptySearches - e.failedSearches > 0)
      .map((e) => PAPER_PROVIDER_NAMES[e.provider] ?? e.provider);
    if (hitProviders.length > 0) {
      paperLines = [`- Academic literature databases searched with results: ${hitProviders.join(", ")}`];
    } else if (paperSearches.length > 0) {
      paperLines = [
        `- Academic literature databases: all searched providers failed (${paperSearches.map((e) => `${PAPER_PROVIDER_NAMES[e.provider] ?? e.provider}: ${e.lastError ?? "failed"}`).join(", ")})`,
      ];
    } else {
      paperLines = [];
    }
  } else {
    paperLines = paperSearches.map((entry) => {
      const failure = entry.lastError != null ? `, last error: ${entry.lastError}` : "";
      return `- ${PAPER_PROVIDER_NAMES[entry.provider] ?? entry.provider} [literature search]: ${plural(entry.searches, "search")} (${entry.emptySearches} empty, ${entry.failedSearches} failed)${failure}`;
    });
  }
  // A literature-only run lists its paper searches only, not a line saying no database was used.
  if (sources.length === 0) return paperLines.join("\n");

  const sourceLines = sources.map((source) => {
    const entry = bySource.get(source);
    const requested = requestedSources.includes(source) ? "explicitly requested, " : "";
    const citedCount = cited.get(source)?.size ?? 0;
    if (entry == null || entry.searches + entry.reads === 0) {
      const state =
        citedCount > 0
          ? `no live query in this process, ${plural(citedCount, "cited record")} restored from a frozen run snapshot`
          : "not queried in this run, 0 cited";
      return `- ${sourceName(source)} [${source}]: ${requested}${state}`;
    }
    const searches = `${plural(entry.searches, "search")} (${entry.emptySearches} empty, ${entry.failedSearches} failed)`;
    const reads = `${plural(entry.reads, "record read")} (${entry.emptyReads} not found, ${entry.failedReads} failed)`;
    return `- ${sourceName(source)} [${source}]: ${requested}${searches}, ${reads}, ${citedCount} cited`;
  });
  return [...paperLines, ...sourceLines].join("\n");
}
