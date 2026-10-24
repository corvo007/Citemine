import { DATABASE_SOURCE_NAMES, type DatabaseSource } from "@/Types/Database";
import type { DrEvidenceItem } from "@/Types/DeepResearch";
import { extractCanonicalCitationIds } from "@/Services/Query/CitationRepair";
import { detectRequestedDomainEvidence, type RequestedDomainEvidence } from "@/Lib/RequestedDomainEvidence";

export type ActivitySource = DatabaseSource | "clinicaltrials_gov" | "fda_label" | "faers";

export interface SourceActivityEntry {
  source: ActivitySource;
  searches: number;
  emptySearches: number;
  failedSearches: number;
  reads: number;
  emptyReads: number;
  failedReads: number;
}

const SOURCE_NAMES: Record<ActivitySource, string> = {
  ...DATABASE_SOURCE_NAMES,
  clinicaltrials_gov: "ClinicalTrials.gov",
  fda_label: "openFDA drug labels (SPL)",
  faers: "FAERS (openFDA)",
};

/**
 * Live upstream requests made by one DR run, recorded where the requests are issued.
 *
 * Statements about the process ("EMA was searched", "Drugs@FDA was not available") must match
 * what the run did. The model's memory of earlier steps, or a review written before revision, is
 * not a record of that. Run-cache hits are not counted again.
 */
export class SourceActivityLog {
  private readonly entries = new Map<ActivitySource, SourceActivityEntry>();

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
      if (error instanceof Error && error.name === "AbortError") {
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

/**
 * Whether a role needs the registry, regulator and database evidence rules: the question names
 * such a source, or the run already holds one of its records.
 */
export function domainSourcesInPlay(question: string, evidenceRegistry: Map<string, DrEvidenceItem>): boolean {
  if (requestedActivitySources(detectRequestedDomainEvidence(question)).length > 0) return true;
  for (const item of evidenceRegistry.values()) if (item.kind !== "paper_chunk") return true;
  return false;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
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
): string {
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
  // A literature-only run gets no source section at all, not a line saying no database was used.
  if (sources.length === 0) return "";

  return sources
    .map((source) => {
      const entry = bySource.get(source);
      const requested = requestedSources.includes(source) ? "explicitly requested; " : "";
      const citedCount = cited.get(source)?.size ?? 0;
      if (entry == null || entry.searches + entry.reads === 0) {
        const state =
          citedCount > 0
            ? `no live query in this process; ${plural(citedCount, "cited record")} restored from a frozen run snapshot`
            : "not queried in this run; 0 cited";
        return `- ${SOURCE_NAMES[source]} [${source}]: ${requested}${state}`;
      }
      const searches = `${plural(entry.searches, "search")} (${entry.emptySearches} empty, ${entry.failedSearches} failed)`;
      const reads = `${plural(entry.reads, "record read")} (${entry.emptyReads} not found, ${entry.failedReads} failed)`;
      return `- ${SOURCE_NAMES[source]} [${source}]: ${requested}${searches}; ${reads}; ${citedCount} cited`;
    })
    .join("\n");
}
