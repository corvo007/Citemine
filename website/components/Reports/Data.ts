import oralProtacRaw from "@/content/reports/oral-protac.json";
import cuproptosisRaw from "@/content/reports/cuproptosis.json";
import type {
  ReportReference,
  ReportSlug,
  ResearchNoteRole,
  ReviewIssueImpact,
  ReviewIssueStatus,
  SampleReport,
  SampleResearchNote,
  SampleReviewIssue,
} from "./Types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function parseReference(raw: unknown): ReportReference | null {
  if (!isRecord(raw) || typeof raw.refNum !== "number") return null;
  const kind = raw.kind;

  if (kind === "clinical_trial") {
    return {
      kind: "clinical_trial",
      refNum: raw.refNum,
      nctId: asString(raw.nctId),
      title: asString(raw.title),
      phase: asNullableString(raw.phase),
      status: asNullableString(raw.status),
      hasResults: raw.hasResults === true,
      enrollment: asNullableNumber(raw.enrollment),
      sponsor: asNullableString(raw.sponsor),
      conditions: asStringArray(raw.conditions),
      interventions: asStringArray(raw.interventions),
      summary: asString(raw.summary),
      url: asString(raw.url),
    };
  }

  if (kind === "fda_label") {
    return {
      kind: "fda_label",
      refNum: raw.refNum,
      brandName: asString(raw.brandName),
      genericName: asString(raw.genericName),
      applicationNumber: asString(raw.applicationNumber),
      effectiveDate: asString(raw.effectiveDate),
      manufacturer: asString(raw.manufacturer),
      summary: asString(raw.summary),
      url: asString(raw.url),
    };
  }

  return {
    kind: "paper",
    refNum: raw.refNum,
    title: asString(raw.title),
    authors: asString(raw.authors),
    year: asNullableNumber(raw.year),
    journal: asString(raw.journal),
    quartile: asNullableString(raw.quartile),
    doi: asNullableString(raw.doi),
    pmid: asNullableString(raw.pmid),
    pageNumber: asNullableNumber(raw.pageNumber),
    excerpt: asString(raw.excerpt),
  };
}

const NOTE_ROLES = new Set<ResearchNoteRole>(["coordinator", "researcher", "evaluator", "reviewer"]);
const ISSUE_IMPACTS = new Set<ReviewIssueImpact>(["critical", "major", "minor"]);
const ISSUE_STATUSES = new Set<ReviewIssueStatus>(["revised", "accepted", "deferred", "rejected", "advisory"]);

function parseResearchNote(raw: unknown): SampleResearchNote | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.role !== "string") return null;
  if (!NOTE_ROLES.has(raw.role as ResearchNoteRole)) return null;
  const bodyMarkdown = asString(raw.bodyMarkdown);
  if (!bodyMarkdown) return null;
  return {
    id: raw.id,
    role: raw.role as ResearchNoteRole,
    round: asNullableNumber(raw.round),
    title: asString(raw.title),
    charCount: asNullableNumber(raw.charCount) ?? bodyMarkdown.length,
    bodyMarkdown,
    bodyMarkdownEn: asNullableString(raw.bodyMarkdownEn) ?? undefined,
  };
}

function parseReviewIssue(raw: unknown): SampleReviewIssue | null {
  if (!isRecord(raw) || typeof raw.id !== "string") return null;
  const impact = typeof raw.impact === "string" && ISSUE_IMPACTS.has(raw.impact as ReviewIssueImpact)
    ? (raw.impact as ReviewIssueImpact)
    : "major";
  const status = typeof raw.status === "string" && ISSUE_STATUSES.has(raw.status as ReviewIssueStatus)
    ? (raw.status as ReviewIssueStatus)
    : "advisory";
  const problem = asString(raw.problem);
  if (!problem) return null;
  return {
    id: raw.id,
    impact,
    section: asString(raw.section),
    sectionEn: asNullableString(raw.sectionEn) ?? undefined,
    paragraphAnchor: asNullableString(raw.paragraphAnchor),
    paragraphAnchorEn: asNullableString(raw.paragraphAnchorEn),
    problem,
    problemEn: asNullableString(raw.problemEn) ?? undefined,
    status,
    rationale: asString(raw.rationale),
    rationaleEn: asNullableString(raw.rationaleEn) ?? undefined,
  };
}

function parseReport(raw: unknown, expectedSlug: ReportSlug): SampleReport {
  if (!isRecord(raw) || !isRecord(raw.stats) || !Array.isArray(raw.references)) {
    throw new Error(`Invalid sample report data for ${expectedSlug}`);
  }
  const references = raw.references
    .map(parseReference)
    .filter((item): item is ReportReference => item != null);
  const researchNotes = Array.isArray(raw.researchNotes)
    ? raw.researchNotes.map(parseResearchNote).filter((item): item is SampleResearchNote => item != null)
    : [];
  const reviewIssues = Array.isArray(raw.reviewIssues)
    ? raw.reviewIssues.map(parseReviewIssue).filter((item): item is SampleReviewIssue => item != null)
    : [];

  return {
    slug: expectedSlug,
    titleZh: asString(raw.titleZh),
    titleEn: asString(raw.titleEn),
    fieldZh: asString(raw.fieldZh),
    fieldEn: asString(raw.fieldEn),
    metricsZh: asString(raw.metricsZh),
    metricsEn: asString(raw.metricsEn),
    stats: {
      sections: asNullableNumber(raw.stats.sections) ?? 0,
      citations: asNullableNumber(raw.stats.citations) ?? references.length,
      tables: asNullableNumber(raw.stats.tables) ?? 0,
      diagrams: asNullableNumber(raw.stats.diagrams) ?? 0,
      durationMin: asNullableNumber(raw.stats.durationMin) ?? 0,
      costUsd: asString(raw.stats.costUsd),
    },
    bodyMarkdown: asString(raw.bodyMarkdown),
    bodyMarkdownEn: asString(raw.bodyMarkdownEn),
    references,
    researchNotes,
    reviewIssues,
  };
}

const REPORTS: readonly SampleReport[] = [
  parseReport(oralProtacRaw, "oral-protac"),
  parseReport(cuproptosisRaw, "cuproptosis"),
];

export const REPORT_SLUGS: readonly ReportSlug[] = ["oral-protac", "cuproptosis"];

export function getSampleReport(slug: string): SampleReport | null {
  return REPORTS.find((item) => item.slug === slug) ?? null;
}
