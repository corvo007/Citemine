import type {
  ClinicalTrialSummary,
  ClinicalTrialDetail,
  TrialOutcomeResult,
  GetTrialBody,
  TrialSearchPage,
} from "@/Types/Domain";
import { readEvidencePage } from "@/Lib/EvidenceRead";
import { localDate } from "@/Lib/LocalDate";

/**
 * LLM-facing formatting for ClinicalTrials.gov data, with truncation to bound context.
 *
 * The client (ClinicalTrials.ts) returns complete data; presentation-side truncation lives here —
 * the context edge — so raw data stays lossless while what reaches an LLM/tool result is bounded.
 * Verbose free-text is length-capped; large result/AE lists are count-capped with an explicit
 * "+N more" marker so nothing silently vanishes.
 */

const MAX_LIST_SUMMARY = 220; // briefSummary chars per list item
const MAX_DETAIL_SUMMARY = 700; // briefSummary chars in a detail block
const MAX_ELIGIBILITY = 900; // eligibility criteria chars in a detail block
const MAX_OUTCOME_RESULTS = 8; // posted outcome measures shown
const MAX_OUTCOME_SERIES = 6; // timepoints/subgroups shown per outcome measure
const MAX_SECONDARY_OUTCOMES = 8; // declared secondary outcomes shown
const MAX_SERIOUS_AES = 10; // serious adverse-event rows shown
const MAX_LINKED_PUBLICATIONS = 12; // CT.gov-linked reports shown to the agent
const MAX_PUBLICATION_CITATION = 320;
const MAX_DETAIL_CHARS = 7900; // final guard against external records growing across several bounded fields

/** Results modules a reader of section=results looks for, placed ahead of participant flow and baseline. */
const LEADING_RESULTS_MODULES = ["outcomeMeasuresModule", "adverseEventsModule"];

/** The registry's results modules with outcome measures and adverse events first; the rest keep their order. */
function resultsModulesFirst(results: unknown): unknown {
  if (results == null || typeof results !== "object" || Array.isArray(results)) return results;
  const rank = (key: string) => {
    const index = LEADING_RESULTS_MODULES.indexOf(key);
    return index < 0 ? LEADING_RESULTS_MODULES.length : index;
  };
  return Object.fromEntries(Object.entries(results).sort(([a], [b]) => rank(a) - rank(b)));
}

function trialSectionContent(t: ClinicalTrialDetail, section: NonNullable<GetTrialBody["section"]>): string {
  if (section === "raw")
    return t.rawRecord == null
      ? "This historical snapshot has no raw payload. Use section=all for all preserved fields; raw data was not fetched during restore."
      : JSON.stringify(t.rawRecord, null, 2);
  const raw = t.rawRecord;
  if (raw != null && typeof raw === "object" && !Array.isArray(raw)) {
    const protocol = raw["protocolSection"];
    const results = raw["resultsSection"];
    if (section === "protocol") return JSON.stringify(protocol ?? null, null, 2);
    if (section === "results") return JSON.stringify(resultsModulesFirst(results ?? null), null, 2);
    if (section === "eligibility" || section === "publications") {
      if (protocol != null && typeof protocol === "object" && !Array.isArray(protocol))
        return JSON.stringify(
          protocol[section === "eligibility" ? "eligibilityModule" : "referencesModule"] ?? null,
          null,
          2,
        );
    }
    if (section === "adverse_events" && results != null && typeof results === "object" && !Array.isArray(results))
      return JSON.stringify(results["adverseEventsModule"] ?? null, null, 2);
  }
  if (section === "eligibility") return t.eligibilityCriteria ?? "No eligibility criteria in snapshot.";
  if (section === "results") return JSON.stringify(t.outcomeResults, null, 2);
  if (section === "adverse_events") return JSON.stringify(t.adverseEvents, null, 2);
  if (section === "publications") return JSON.stringify(t.linkedPublications ?? [], null, 2);
  return JSON.stringify(t, null, 2);
}

function truncate(text: string | null, max: number): string | null {
  if (text == null) return null;
  return text.length > max ? `${text.slice(0, max).trimEnd()} …[truncated ${text.length - max} chars]` : text;
}

function boundDetailOutput(body: string, footer: string): string {
  const unbounded = `${body}\n${footer}`;
  if (unbounded.length <= MAX_DETAIL_CHARS) return unbounded;

  let omitted = Math.max(body.length - (MAX_DETAIL_CHARS - footer.length - 160), 0);
  let prefix = body;
  for (let i = 0; i < 5; i++) {
    const marker = `\n\n…[bounded display omitted ${omitted} additional characters; use the trial URL or frozen typed snapshot for the complete record]`;
    const available = Math.max(MAX_DETAIL_CHARS - footer.length - marker.length - 1, 0);
    prefix = body.slice(0, available).trimEnd();
    const nextOmitted = body.length - prefix.length;
    if (nextOmitted === omitted) return `${prefix}${marker}\n${footer}`;
    omitted = nextOmitted;
  }
  const marker = "\n\n…[bounded display truncated; use the trial URL or frozen typed snapshot for the complete record]";
  const available = Math.max(MAX_DETAIL_CHARS - footer.length - marker.length - 1, 0);
  return `${body.slice(0, available).trimEnd()}${marker}\n${footer}`;
}

/** One-block summary for a search-result list item. */
export function formatTrialSummary(t: ClinicalTrialSummary): string {
  const bits = [
    t.acronym,
    t.phase,
    t.status,
    t.enrollment != null ? `n=${t.enrollment}` : null,
    t.startDate != null || t.completionDate != null ? `${t.startDate ?? "?"}→${t.completionDate ?? "?"}` : null,
    t.leadSponsor,
    t.hasResults ? "results✓" : null,
  ].filter((b): b is string => b != null);
  const lines = [`[${t.nctId}] ${t.title}`, `  ${bits.join(" | ")}`];
  if (t.conditions.length > 0) lines.push(`  Conditions: ${t.conditions.slice(0, 6).join("; ")}`);
  if (t.interventions.length > 0) lines.push(`  Interventions: ${t.interventions.slice(0, 8).join("; ")}`);
  if (t.primaryOutcome != null) lines.push(`  Primary outcome: ${t.primaryOutcome}`);
  const brief = truncate(t.briefSummary, MAX_LIST_SUMMARY);
  if (brief != null) lines.push(`  ${brief}`);
  return lines.join("\n");
}

/** Format a list of search results. */
export function formatTrialList(trials: ClinicalTrialSummary[], page?: TrialSearchPage): string {
  const paging =
    page == null
      ? ""
      : `\nSearch pagination: ${JSON.stringify({ totalCount: page.totalCount, returned: trials.length, nextCursor: page.nextCursor, sourceUrl: page.sourceUrl })}\nRepeat the same filters with cursor=nextCursor to continue.\n`;
  if (trials.length === 0) return `No clinical trials found.${paging}`;
  return (
    `${trials.length} trial(s):\n${paging}\n` +
    trials.map(formatTrialSummary).join("\n\n") +
    "\n\nUse get_trial_details with an nctId for full protocol + posted results."
  );
}

function formatOutcomeResult(o: TrialOutcomeResult): string {
  const groupTitle = new Map(o.groups.map((g) => [g.id, g.title]));
  const head = `${o.type} — ${o.title}${o.unitOfMeasure != null ? ` (${o.unitOfMeasure})` : ""}${o.timeFrame != null ? ` [${o.timeFrame}]` : ""}`;
  const withValues = o.series.filter((s) => s.values.length > 0);
  const shownSeries = withValues.slice(0, MAX_OUTCOME_SERIES);
  const measured = shownSeries.map((s) => {
    const label = [s.classTitle, s.categoryTitle].filter((x): x is string => x != null).join(" / ");
    const values = s.values.map((v) => `${groupTitle.get(v.groupId) ?? v.groupId}: ${v.value ?? "n/a"}`).join(" | ");
    return `  ${label.length > 0 ? `${label} → ` : ""}${values}`;
  });
  if (withValues.length > shownSeries.length) {
    measured.push(
      `  …(+${withValues.length - shownSeries.length} more timepoints/subgroups — see URL for the full table)`,
    );
  }
  const stats = o.analyses
    .map((a) => {
      const parts = [
        a.pValue != null ? `p=${a.pValue}` : null,
        a.statisticalMethod,
        a.paramType != null && a.paramValue != null ? `${a.paramType} ${a.paramValue}` : null,
        a.ciLower != null && a.ciUpper != null
          ? `${a.ciPercent != null ? a.ciPercent + "% " : ""}CI [${a.ciLower}, ${a.ciUpper}]`
          : null,
      ].filter((p): p is string => p != null);
      return parts.length > 0 ? `  analysis: ${parts.join(", ")}` : null;
    })
    .filter((s): s is string => s != null);
  return [head, ...measured, ...stats].filter((l): l is string => l != null).join("\n");
}

/** Full detail block: protocol + eligibility + declared outcomes + posted results, all bounded. */
export function formatTrialDetail(
  t: ClinicalTrialDetail,
  accessDate: string = localDate(),
  options: Partial<GetTrialBody> = {},
): string {
  if ((options.section != null && options.section !== "summary") || options.cursor != null) {
    const section = options.section ?? "all";
    const content = trialSectionContent(t, section);
    return readEvidencePage(
      content,
      `[${t.nctId}] ${t.title}\n${t.url}\nAccessed: ${accessDate}; section: ${section}; record updated: ${t.lastUpdate ?? "unknown"}`,
      options,
    );
  }
  const acronym = t.acronym != null ? ` (${t.acronym})` : "";
  const lines: string[] = [`[${t.nctId}] ${t.title}${acronym}`];
  if (t.officialTitle != null && t.officialTitle !== t.title) lines.push(`Official: ${t.officialTitle}`);
  const meta = [
    t.phase,
    t.status,
    t.studyType,
    t.enrollment != null ? `n=${t.enrollment}` : null,
    t.leadSponsor,
    `${t.startDate ?? "?"}→${t.completionDate ?? "?"}`,
  ].filter((b): b is string => b != null);
  lines.push(meta.join(" | "), `URL: ${t.url}`);
  const design = [
    t.allocation != null ? `allocation=${t.allocation}` : null,
    t.interventionModel != null ? `model=${t.interventionModel}` : null,
    t.primaryPurpose != null ? `purpose=${t.primaryPurpose}` : null,
    t.masking != null ? `masking=${t.masking}` : null,
  ].filter((value): value is string => value != null);
  if (design.length > 0) lines.push(`Design: ${design.join(" | ")}`);
  if (t.resultsFirstPosted != null) lines.push(`Results first posted: ${t.resultsFirstPosted}`);
  if (t.conditions.length > 0) lines.push(`Conditions: ${t.conditions.join("; ")}`);
  if (t.interventions.length > 0) lines.push(`Interventions: ${t.interventions.join("; ")}`);

  const brief = truncate(t.briefSummary, MAX_DETAIL_SUMMARY);
  if (brief != null) lines.push(`\nSummary: ${brief}`);

  const elig = truncate(t.eligibilityCriteria, MAX_ELIGIBILITY);
  if (elig != null) {
    const demo = [
      t.sex,
      t.minimumAge != null ? `≥${t.minimumAge}` : null,
      t.maximumAge != null ? `≤${t.maximumAge}` : null,
    ]
      .filter((d): d is string => d != null)
      .join(", ");
    lines.push(`\nEligibility${demo.length > 0 ? ` (${demo})` : ""}: ${elig}`);
  }

  if (t.primaryOutcomes.length > 0) {
    lines.push("\nPrimary outcomes (declared):");
    for (const o of t.primaryOutcomes) lines.push(`  · ${o.measure}${o.timeFrame != null ? ` [${o.timeFrame}]` : ""}`);
  }
  if (t.secondaryOutcomes.length > 0) {
    const shown = t.secondaryOutcomes.slice(0, MAX_SECONDARY_OUTCOMES);
    lines.push("\nSecondary outcomes (declared):");
    for (const o of shown) lines.push(`  · ${o.measure}`);
    if (t.secondaryOutcomes.length > shown.length) {
      lines.push(`  · …(+${t.secondaryOutcomes.length - shown.length} more)`);
    }
  }

  if (t.outcomeResults.length > 0) {
    const shown = t.outcomeResults.slice(0, MAX_OUTCOME_RESULTS);
    lines.push(`\nPosted results (${t.outcomeResults.length} outcome measure(s)):`);
    for (const o of shown) lines.push(formatOutcomeResult(o));
    if (t.outcomeResults.length > shown.length) {
      lines.push(
        `…(+${t.outcomeResults.length - shown.length} more outcome measures — use the URL for the full results table)`,
      );
    }
  } else if (!t.hasResults) {
    lines.push("\nPosted results: none.");
  }

  if (t.adverseEvents != null) {
    const ae = t.adverseEvents;
    lines.push(`\nAdverse events (serious, reporting threshold ${ae.frequencyThreshold ?? "?"}%):`);
    for (const g of ae.groups) {
      lines.push(
        `  ${g.title}: serious ${g.seriousAffected ?? "?"}/${g.seriousAtRisk ?? "?"}, other ${g.otherAffected ?? "?"}/${g.otherAtRisk ?? "?"}`,
      );
    }
    const shownAe = ae.seriousEvents.slice(0, MAX_SERIOUS_AES);
    for (const e of shownAe) {
      const byGroup = e.byGroup.map((b) => `${b.numAffected ?? 0}/${b.numAtRisk ?? "?"}`).join(", ");
      lines.push(`  · ${e.term}${e.organSystem != null ? ` (${e.organSystem})` : ""}: ${byGroup}`);
    }
    if (ae.seriousEvents.length > shownAe.length) {
      lines.push(`  · …(+${ae.seriousEvents.length - shownAe.length} more serious events)`);
    }
  }

  const linkedPublications = t.linkedPublications ?? [];
  if (linkedPublications.length > 0) {
    // CT.gov records can contain many BACKGROUND references before the reports that matter for
    // outcome interpretation. Preserve API order within each group, but always spend the bounded
    // display budget on RESULT publications first so truncation cannot preferentially hide them.
    const resultPublications = linkedPublications.filter(
      (publication) => publication.type?.trim().toUpperCase() === "RESULT",
    );
    const otherPublications = linkedPublications.filter(
      (publication) => publication.type?.trim().toUpperCase() !== "RESULT",
    );
    const shown = [...resultPublications, ...otherPublications].slice(0, MAX_LINKED_PUBLICATIONS);
    lines.push(
      "\nLinked publications from this registry record (locate the peer-reviewed primary results paper before using registry results as the main efficacy/safety source):",
    );
    for (const publication of shown) {
      const ids = [
        publication.pmid != null ? `PMID ${publication.pmid}` : null,
        publication.doi != null ? `DOI ${publication.doi}` : null,
        publication.type,
      ].filter((value): value is string => value != null);
      const citation = truncate(publication.citation, MAX_PUBLICATION_CITATION) ?? publication.citation;
      lines.push(`  • ${ids.length > 0 ? `${ids.join(" | ")} | ` : ""}${citation}`);
    }
    if (linkedPublications.length > shown.length) {
      lines.push(`  • … +${linkedPublications.length - shown.length} more linked publications`);
    }
    lines.push(
      "  Registry plus result/protocol publications that explicitly identify this NCT describe one underlying study; BACKGROUND references are discovery leads and do not automatically count as the same studyUnit.",
    );
  }

  const footer = `(ClinicalTrials.gov; record ${t.nctId}, accessed ${accessDate}.)\nRead complete content with get_trial_details(nctId, section="all" or "raw" or a named section); use returned nextCursor for continuation.`;
  return boundDetailOutput(lines.join("\n"), footer);
}
