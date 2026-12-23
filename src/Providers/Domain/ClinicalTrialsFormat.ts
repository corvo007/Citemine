import type {
  ClinicalTrialSummary,
  ClinicalTrialDetail,
  TrialOutcomeResult,
  TrialAdverseEvents,
  GetTrialBody,
  TrialSearchPage,
} from "@/Types/Domain";
import { readEvidencePage } from "@/Lib/Evidence/EvidenceRead";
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

function trialSectionContent(t: ClinicalTrialDetail, section: NonNullable<GetTrialBody["section"]>): string {
  if (section === "raw")
    return t.rawRecord == null
      ? "This historical snapshot has no raw payload. Use section=all for all preserved fields; raw data was not fetched during restore."
      : JSON.stringify(t.rawRecord, null, 2);
  // Posted results read as the summary writes them, complete: every measure, slice and event.
  if (section === "results") return formatPostedResults(t);
  if (section === "adverse_events")
    return t.adverseEvents != null
      ? formatAdverseEvents(t.adverseEvents).join("\n")
      : "No adverse events are posted for this trial.";
  const raw = t.rawRecord;
  if (raw != null && typeof raw === "object" && !Array.isArray(raw)) {
    const protocol = raw["protocolSection"];
    if (section === "protocol") return JSON.stringify(protocol ?? null, null, 2);
    if (section === "eligibility" || section === "publications") {
      if (protocol != null && typeof protocol === "object" && !Array.isArray(protocol))
        return JSON.stringify(
          protocol[section === "eligibility" ? "eligibilityModule" : "referencesModule"] ?? null,
          null,
          2,
        );
    }
  }
  if (section === "eligibility") return t.eligibilityCriteria ?? "No eligibility criteria in snapshot.";
  if (section === "publications") return JSON.stringify(t.linkedPublications ?? [], null, 2);
  const { rawRecord: _raw, ...typed } = t;
  return JSON.stringify(typed, null, 2);
}

/** A text at most this share over its cap is shown whole: cutting a few characters only swaps them for the marker. */
const TRUNCATION_SLACK = 0.2;

function truncate(text: string | null, max: number): string | null {
  if (text == null || text.length <= max * (1 + TRUNCATION_SLACK)) return text;
  return `${text.slice(0, max).trimEnd()} …[truncated ${text.length - max} chars]`;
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

function formatEnrollment(count: number | null, type?: string | null): string | null {
  if (count == null) return null;
  return type != null ? `n=${count} (${registryWords(type)})` : `n=${count}`;
}

function formatDateSpan(
  start: string | null,
  startType: string | null | undefined,
  completion: string | null,
  completionType: string | null | undefined,
): string | null {
  if (start == null && completion == null) return null;
  const fmt = (date: string | null, type: string | null | undefined) =>
    date == null ? "?" : type != null ? `${date} (${registryWords(type)})` : date;
  return `${fmt(start, startType)}→${fmt(completion, completionType)}`;
}

/** One-block summary for a search-result list item. */
export function formatTrialSummary(t: ClinicalTrialSummary): string {
  const bits = [
    t.acronym,
    t.phase,
    t.status,
    formatEnrollment(t.enrollment, t.enrollmentType),
    formatDateSpan(t.startDate, t.startDateType, t.completionDate, t.completionDateType),
    t.leadSponsor,
    t.hasResults ? "results✓" : null,
  ].filter((b): b is string => b != null);
  const lines = [`[${t.nctId}] ${t.title}`, `  ${bits.join(" | ")}`];
  if (t.whyStopped != null) lines.push(`  Why stopped: ${t.whyStopped}`);
  if (t.conditions.length > 0) lines.push(`  Conditions: ${t.conditions.slice(0, 6).join("; ")}`);
  if (t.interventions.length > 0) lines.push(`  Interventions: ${t.interventions.slice(0, 8).join("; ")}`);
  if (t.primaryOutcome != null) lines.push(`  Primary outcome: ${t.primaryOutcome}`);
  // One block per trial: the summary's paragraph breaks would leave its indentation.
  const brief = truncate(t.briefSummary?.replace(/\s+/gu, " ").trim() ?? null, MAX_LIST_SUMMARY);
  if (brief != null) lines.push(`  ${brief}`);
  return lines.join("\n");
}

/** Format a list of search results. A next page is offered only when the registry returned a cursor for it. */
export function formatTrialList(trials: ClinicalTrialSummary[], page?: TrialSearchPage): string {
  const next = page?.nextCursor != null ? ` Next page: repeat the same filters with cursor="${page.nextCursor}".` : "";
  if (trials.length === 0) return `No clinical trials found.${next}`;
  const total = page?.totalCount != null ? ` of ${page.totalCount}` : "";
  const paging =
    page == null
      ? ""
      : `\n${next.length > 0 ? `Showing ${trials.length}${total}.${next}` : `Showing ${trials.length}${total}; no more pages.`}\n`;
  return (
    `${trials.length} trial(s):\n${paging}\n` +
    trials.map(formatTrialSummary).join("\n\n") +
    "\n\nUse get_trial_details with an nctId for full protocol + posted results."
  );
}

/** A registry code as words: GEOMETRIC_MEAN → geometric mean; "Standard Deviation" → standard deviation. */
function registryWords(value: string): string {
  return value.replace(/_/gu, " ").toLowerCase();
}

/** A measured value with its dispersion: "78400 (24)", "12.1 (10.2 to 14.0)". */
function measuredValue(v: TrialOutcomeResult["series"][number]["values"][number]): string {
  const value = v.value ?? "n/a";
  if (v.lowerLimit != null || v.upperLimit != null)
    return `${value} (${v.lowerLimit ?? "?"} to ${v.upperLimit ?? "?"})`;
  return v.spread != null ? `${value} (${v.spread})` : value;
}

/**
 * One posted measure: what it reports, then each timepoint/subgroup's value per group with its
 * dispersion, then the statistical analyses with the groups they compare. The summary caps the slices
 * shown and leaves out the participants analysed; the results section gives everything.
 */
function formatOutcomeResult(o: TrialOutcomeResult, view: "summary" | "complete"): string {
  const groupTitle = new Map(o.groups.map((g) => [g.id, g.title]));
  const group = (id: string) => groupTitle.get(id) ?? id;
  const head = `${o.type} — ${o.title}${o.unitOfMeasure != null ? ` (${o.unitOfMeasure})` : ""}${o.timeFrame != null ? ` [${o.timeFrame}]` : ""}`;
  const reported = [o.paramType, o.dispersionType].map((x) => (x != null ? registryWords(x) : null));
  const reportedLine =
    reported[0] != null || reported[1] != null
      ? `  ${reported[0] ?? "value"}${reported[1] != null && reported[1] !== "not applicable" ? ` (${reported[1]})` : ""}`
      : null;
  const denominators = o.denominators ?? [];
  const participants = o.participants ?? [];
  const denominatorLines =
    view === "complete"
      ? denominators.length > 0
        ? denominators.map(
            (d) => `  analysed (${d.units}): ${d.counts.map((c) => `${group(c.groupId)} ${c.value}`).join(" | ")}`,
          )
        : participants.length > 0
          ? [`  participants analysed: ${participants.map((p) => `${group(p.groupId)} ${p.value}`).join(" | ")}`]
          : []
      : [];
  const withValues = o.series.filter((s) => s.values.length > 0);
  const shownSeries = view === "summary" ? withValues.slice(0, MAX_OUTCOME_SERIES) : withValues;
  const measured = shownSeries.map((s) => {
    const label = [s.classTitle, s.categoryTitle].filter((x): x is string => x != null).join(" / ");
    const values = s.values.map((v) => `${group(v.groupId)}: ${measuredValue(v)}`).join(" | ");
    return `  ${label.length > 0 ? `${label} → ` : ""}${values}`;
  });
  if (withValues.length > shownSeries.length) {
    measured.push(
      `  …(+${withValues.length - shownSeries.length} more timepoints/subgroups — section=results has the full table)`,
    );
  }
  const stats = o.analyses
    .map((a) => {
      const parts = [
        a.pValue != null ? `p=${a.pValue}` : null,
        a.statisticalMethod,
        a.nonInferiorityType != null ? registryWords(a.nonInferiorityType) : null,
        a.paramType != null && a.paramValue != null ? `${a.paramType} ${a.paramValue}` : null,
        a.ciLower != null && a.ciUpper != null
          ? `${a.ciPercent != null ? a.ciPercent + "% " : ""}CI [${a.ciLower}, ${a.ciUpper}]`
          : null,
        view === "complete" && a.statisticalComment != null ? `note: ${a.statisticalComment}` : null,
      ].filter((p): p is string => p != null);
      const compared = a.groupIds.length > 0 ? ` (${a.groupIds.map(group).join(" vs ")})` : "";
      return parts.length > 0 ? `  analysis${compared}: ${parts.join(", ")}` : null;
    })
    .filter((s): s is string => s != null);
  return [head, reportedLine, ...denominatorLines, ...measured, ...stats]
    .filter((l): l is string => l != null)
    .join("\n");
}

/**
 * Adverse events: each group's serious and other totals, then events as affected/at risk per group in
 * the groups' order. The summary lists the first serious events only; the complete view every serious
 * and other event.
 */
function formatAdverseEvents(ae: TrialAdverseEvents, maxSerious?: number): string[] {
  const order = ae.groups.map((g) => g.id);
  const counts = (e: TrialAdverseEvents["seriousEvents"][number]) =>
    order
      .map((id) => e.byGroup.find((b) => b.groupId === id))
      .map((b) => {
        const base = `${b?.numAffected ?? 0}/${b?.numAtRisk ?? "?"}`;
        return maxSerious == null && b?.numEvents != null ? `${base} (${b.numEvents} events)` : base;
      })
      .join(", ");
  const eventLine = (e: TrialAdverseEvents["seriousEvents"][number]) =>
    `  · ${e.term}${e.organSystem != null ? ` (${e.organSystem})` : ""}: ${counts(e)}`;
  const lines = [
    maxSerious != null
      ? `Adverse events (serious, reporting threshold ${ae.frequencyThreshold ?? "?"}%):`
      : `Adverse events${ae.timeFrame != null ? ` [${ae.timeFrame}]` : ""} — affected/at risk per group, in this order:`,
    ...ae.groups.map((g) => {
      const deaths =
        g.deathsAffected != null || g.deathsAtRisk != null
          ? `, deaths ${g.deathsAffected ?? "?"}/${g.deathsAtRisk ?? "?"}`
          : "";
      const desc = maxSerious == null && g.description != null ? ` (${g.description})` : "";
      return `  ${g.title}${desc}: serious ${g.seriousAffected ?? "?"}/${g.seriousAtRisk ?? "?"}, other ${g.otherAffected ?? "?"}/${g.otherAtRisk ?? "?"}${deaths}`;
    }),
  ];
  const shownSerious = maxSerious != null ? ae.seriousEvents.slice(0, maxSerious) : ae.seriousEvents;
  if (maxSerious == null) lines.push(`Serious events (${ae.seriousEvents.length}):`);
  lines.push(...shownSerious.map(eventLine));
  if (ae.seriousEvents.length > shownSerious.length) {
    lines.push(`  · …(+${ae.seriousEvents.length - shownSerious.length} more serious events)`);
  }
  if (maxSerious == null) {
    const other = ae.otherEvents ?? [];
    lines.push(`Other events posted at ${ae.frequencyThreshold ?? "?"}% or more in a group (${other.length}):`);
    lines.push(...other.map(eventLine));
  }
  return lines;
}

/** Every posted outcome measure, baseline characteristic and adverse event, as text (section=results). */
function formatPostedResults(t: ClinicalTrialDetail): string {
  if (t.outcomeResults.length === 0 && t.adverseEvents == null)
    return t.hasResults
      ? "The registry marks results as posted, but this record holds no outcome measures or adverse events."
      : "No results are posted for this trial.";
  const baseline = t.baselineCharacteristics ?? [];
  const lines = [
    `Outcome measures (${t.outcomeResults.length}):`,
    ...t.outcomeResults.map((o) => formatOutcomeResult(o, "complete")),
  ];
  if (baseline.length > 0)
    lines.push(
      "",
      `Baseline characteristics (${baseline.length}):`,
      ...baseline.map((o) => formatOutcomeResult(o, "complete")),
    );
  if (t.adverseEvents != null) lines.push("", ...formatAdverseEvents(t.adverseEvents));
  lines.push("", "Participant flow and the registry's limitations note are in section=raw.");
  return lines.join("\n");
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
    formatEnrollment(t.enrollment, t.enrollmentType),
    t.leadSponsor,
    formatDateSpan(t.startDate, t.startDateType, t.completionDate, t.completionDateType) ?? "?→?",
  ].filter((b): b is string => b != null);
  lines.push(meta.join(" | "), `URL: ${t.url}`);
  if (t.whyStopped != null) lines.push(`Why stopped: ${t.whyStopped}`);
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
    for (const o of shown) lines.push(formatOutcomeResult(o, "summary"));
    if (t.outcomeResults.length > shown.length) {
      lines.push(`…(+${t.outcomeResults.length - shown.length} more outcome measures — section=results has them all)`);
    }
  } else if (!t.hasResults) {
    lines.push("\nPosted results: none.");
  }

  if (t.adverseEvents != null) lines.push("", ...formatAdverseEvents(t.adverseEvents, MAX_SERIOUS_AES));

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
