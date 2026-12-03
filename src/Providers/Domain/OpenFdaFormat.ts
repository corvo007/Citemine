import {
  type FdaAdverseEventSummary,
  type FdaDrugLabel,
  type FdaDrugLabelCandidate,
  type FdaDrugLabelLookup,
  type FdaLabelSection,
  type GetDrugLabelBody,
  FDA_LABEL_SECTIONS,
} from "@/Types/Domain";
import { readEvidencePage } from "@/Lib/Evidence/EvidenceRead";
import { localDate } from "@/Lib/LocalDate";

/** Single display choke point: snapshots retain complete supported text; Agent/MCP output is bounded here. */

const DEFAULT_LABEL_SECTIONS: FdaLabelSection[] = [...FDA_LABEL_SECTIONS];

const SECTION_TITLES: Record<FdaLabelSection, string> = {
  boxed_warning: "Boxed warning",
  indications_and_usage: "Indications and usage",
  dosage_and_administration: "Dosage and administration",
  contraindications: "Contraindications",
  warnings_and_cautions: "Warnings and precautions",
  adverse_reactions: "Adverse reactions",
  drug_interactions: "Drug interactions",
  clinical_pharmacology: "Clinical pharmacology",
  mechanism_of_action: "Mechanism of action",
  pharmacodynamics: "Pharmacodynamics",
  pharmacokinetics: "Pharmacokinetics",
  clinical_studies: "Clinical studies",
  pregnancy: "Pregnancy",
  pediatric_use: "Pediatric use",
  geriatric_use: "Geriatric use",
  use_in_specific_populations: "Use in specific populations",
};

function oneLine(values: string[]): string {
  return values.length > 0 ? values.join("; ") : "n/a";
}

function displayDate(value: string | null): string {
  if (value == null || !/^\d{8}$/u.test(value)) return value ?? "n/a";
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}

function labelRegulatoryContext(label: Pick<FdaDrugLabelCandidate, "applicationNumbers" | "productTypes">): string {
  const applicationLinked = label.applicationNumbers.filter((number) =>
    /^(?:NDA|ANDA|BLA|NADA|ANADA)\d+/iu.test(number),
  );
  if (applicationLinked.length > 0) {
    return `FDA application-linked SPL (${applicationLinked.join(", ")})`;
  }
  const monographs = label.applicationNumbers.filter((number) => /^M\d+/iu.test(number));
  if (monographs.length > 0) {
    return `OTC monograph/listing context (${monographs.join(", ")}); not an individually approved product application`;
  }
  return "SPL listing context; this snapshot alone does not establish individual FDA approval";
}

/** Whether the labeler holds the application; a repackager copy can lag the holder's current label. */
function applicantNote(label: FdaDrugLabelCandidate): string | null {
  const source = label.labelSource === "dailymed" ? " Text read from DailyMed; openFDA does not hold this SPL." : "";
  if (label.labelerIsApplicant === false) {
    return `Labeler is not the application holder (${label.applicant ?? "unknown"}): a repackager or relabeler copy that can lag the holder's current label.${source}`;
  }
  if (label.labelerIsApplicant === true)
    return `Labeler is the application holder (${label.applicant ?? "unknown"}).${source}`;
  return source.length > 0 ? source.trim() : null;
}

function formatCandidate(candidate: FdaDrugLabelCandidate, index: number): string {
  const name = candidate.brandNames[0] ?? candidate.genericNames[0] ?? candidate.substanceNames[0] ?? "Unnamed label";
  return [
    `${index + 1}. ${name} — SPL setId ${candidate.setId}`,
    `   Generic: ${oneLine(candidate.genericNames)} | Application: ${oneLine(candidate.applicationNumbers)} | Route: ${oneLine(candidate.routes)}`,
    `   Product type: ${oneLine(candidate.productTypes)} | Manufacturer: ${oneLine(candidate.manufacturers)} | Effective: ${displayDate(candidate.effectiveTime)} | Version: ${candidate.version ?? "n/a"}`,
    `   Regulatory context: ${labelRegulatoryContext(candidate)}`,
    ...(applicantNote(candidate) != null ? [`   Labeler: ${applicantNote(candidate)}`] : []),
    `   DailyMed: ${candidate.dailymedUrl}`,
  ].join("\n");
}

export function formatDrugLabelCandidates(lookup: Extract<FdaDrugLabelLookup, { status: "candidates" }>): string {
  const identity = lookup.identity;
  const ingredientText = identity.ingredients.map((item) => `${item.name} (RxCUI ${item.rxcui})`).join("; ") || "n/a";
  const discoveryQuery = new URL(lookup.sourceUrl).searchParams.get("search") ?? "n/a";
  const shown = lookup.candidates.length;
  const omitted = Math.max(lookup.totalMatches - shown, 0);
  return [
    `RxNorm identity: ${identity.matchedConcept.name} (${identity.matchedConcept.tty}, RxCUI ${identity.matchedConcept.rxcui})`,
    `Ingredient identity: ${ingredientText}`,
    `Resolved drug scope: ${identity.queryScope} via ${identity.openFdaSearchField}="${identity.openFdaSearchTerm}"`,
    `openFDA SPL discovery query: ${discoveryQuery}`,
    `Found ${lookup.totalMatches} current SPL label match(es); showing ${shown}${omitted > 0 ? ` (+${omitted} not shown)` : ""}.`,
    `Pagination: offset=${lookup.offset ?? 0}; nextOffset=${lookup.nextOffset ?? "none"}. Continue with the same drugName and offset=nextOffset.`,
    `No cite-ready label was selected. Choose the label whose brand/application/product type/route matches the claim, then call get_drug_label again with its exact setId. Do not cite this candidate list.`,
    "",
    ...lookup.candidates.map(formatCandidate),
  ].join("\n");
}

export function formatDrugLabel(
  label: FdaDrugLabel,
  sections: FdaLabelSection[] = DEFAULT_LABEL_SECTIONS,
  accessDate?: string,
  options: Partial<GetDrugLabelBody> = {},
): string {
  const name = label.brandNames[0] ?? label.genericNames[0] ?? label.substanceNames[0] ?? "Unnamed label";
  const lines = [
    `[FDA SPL ${label.setId}] ${name}`,
    `Generic/substance: ${oneLine(label.genericNames.length > 0 ? label.genericNames : label.substanceNames)}`,
    `Application: ${oneLine(label.applicationNumbers)} | Route: ${oneLine(label.routes)} | Manufacturer: ${oneLine(label.manufacturers)}`,
    `Product type: ${oneLine(label.productTypes)} | Regulatory context: ${labelRegulatoryContext(label)}`,
    `Effective: ${displayDate(label.effectiveTime)} | Version: ${label.version ?? "n/a"} | FDA dataset updated: ${label.datasetLastUpdated ?? "n/a"}`,
    `Product RxCUIs reported by openFDA: ${oneLine(label.productRxcuis)}`,
    ...(applicantNote(label) != null ? [`Labeler: ${applicantNote(label)}`] : []),
    `DailyMed label: ${label.dailymedUrl}`,
  ];
  if (accessDate != null) lines.push(`Accessed: ${accessDate}`);

  for (const section of [...new Set(sections)]) {
    const values = label.sections[section] ?? [];
    if (values.length === 0) continue;
    lines.push("", `### ${SECTION_TITLES[section]}`, values.join("\n\n"));
  }

  lines.push(
    "",
    "Source-role boundary: this is a current Structured Product Label snapshot submitted/listed through FDA labeling systems. It supports what the selected label says about use, dosage, contraindications, warnings, and other SPL content. Describe a use as individually FDA-approved only when the application context above supports that wording; OTC monograph and unclassified SPL records are not product-specific approval evidence. The label is not an independent replication of the clinical trials summarized in it.",
  );
  const content =
    options.raw === true
      ? label.rawRecord == null
        ? "Historical snapshot has no raw payload; read supported sections without raw=true."
        : JSON.stringify(label.rawRecord, null, 2)
      : lines.join("\n");
  const header = `[FDA SPL ${label.setId}] ${name}\n${label.dailymedUrl}\nVersion: ${label.version ?? "unknown"}; sections: ${options.raw === true ? "raw" : sections.join(",")}\nRegulatory context: ${labelRegulatoryContext(label)}. This SPL is not independent trial replication.`;
  const continueHint =
    options.raw === true
      ? `Continue with setId="${label.setId}", raw=true, and cursor=nextCursor (omit cursor if switching parameters).`
      : `Continue with setId="${label.setId}", sections=${JSON.stringify(sections)}, and cursor=nextCursor (keep the exact same sections array; omit cursor to read different sections).`;
  return `Accessed: ${accessDate ?? "unknown"}\n` + readEvidencePage(content, header, options, continueHint);
}

export function formatDrugLabelLookup(
  lookup: FdaDrugLabelLookup,
  sections?: FdaLabelSection[],
  options: Partial<GetDrugLabelBody> = {},
): string {
  if (lookup.status === "candidates") return formatDrugLabelCandidates(lookup);
  if (lookup.status === "not_found") return "No matching current FDA Structured Product Label was found.";
  return formatDrugLabel(lookup.label, sections, localDate(), options);
}

export function formatDrugSafety(summary: FdaAdverseEventSummary, accessDate?: string): string {
  const identity = summary.identity;
  const dateRange =
    summary.query.startDate != null || summary.query.endDate != null
      ? `${summary.query.startDate ?? "earliest available"} to ${summary.query.endDate ?? "latest available"}`
      : "all available reporting dates";
  const lines = [
    `[openFDA FAERS] ${identity.openFdaSearchTerm}`,
    `RxNorm identity: ${identity.matchedConcept.name} (${identity.matchedConcept.tty}, RxCUI ${identity.matchedConcept.rxcui})`,
    `Query scope: ${identity.queryScope} via ${summary.query.searchField} in [${summary.query.searchTerms.map((term) => `"${term}"`).join(", ")}]; date range: ${dateRange}.`,
    "Coverage: exact matching on openFDA harmonized drug fields; records lacking those fields are outside this query. Dates filter FDA receipt dates (receivedate), not event onset dates.",
    `Matching report records: ${summary.totalReportCount}; serious report records: ${summary.seriousReportCount}; report records with death outcome: ${summary.deathReportCount}.`,
    ...(summary.totalReportCount === 0
      ? [
          "No report records matched this exact query scope. Subset counts follow from the empty parent result; no separate aggregation queries were needed.",
        ]
      : []),
    `FDA dataset updated: ${summary.datasetLastUpdated ?? "n/a"}${accessDate != null ? ` | Accessed: ${accessDate}` : ""}`,
    "",
    `Top reported MedDRA reaction terms (reportCount; top ${summary.query.topN}):`,
    ...(summary.topReactions.length > 0
      ? summary.topReactions.map((item, index) => `${index + 1}. ${item.term}: ${item.reportCount}`)
      : ["(No countable reaction terms returned.)"]),
    "",
    `Reproducible reaction-count query: ${summary.sourceUrls.reactionCounts}`,
    "",
    "Interpretation boundary: FAERS is a spontaneous-report signal source. These are report-record counts, not exposed patients or event incidence. The data lack an exposure denominator and are affected by duplicate reports, stimulated/reporting bias, indication and concomitant-drug confounding, and incomplete information. openFDA's flattened report query cannot safely bind a reported indication to the same drug entry, so this summary deliberately does not offer an indication filter. Do not infer prevalence, absolute or relative risk, causality, comparative drug safety, or absence of risk from these counts.",
  ];
  return lines.join("\n");
}
