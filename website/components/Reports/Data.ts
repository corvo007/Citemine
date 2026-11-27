import oralProtacRaw from "@/content/reports/oral-protac.json";
import solidStateRaw from "@/content/reports/solid-state-batteries.json";
import type { ReportReference, ReportSlug, SampleReport } from "./Types";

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

function parseReport(raw: unknown, expectedSlug: ReportSlug): SampleReport {
  if (!isRecord(raw) || !isRecord(raw.stats) || !Array.isArray(raw.references)) {
    throw new Error(`Invalid sample report data for ${expectedSlug}`);
  }
  const references = raw.references
    .map(parseReference)
    .filter((item): item is ReportReference => item != null);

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
  };
}

const REPORTS: readonly SampleReport[] = [
  parseReport(solidStateRaw, "solid-state-batteries"),
  parseReport(oralProtacRaw, "oral-protac"),
];

export const REPORT_SLUGS: readonly ReportSlug[] = ["solid-state-batteries", "oral-protac"];

export function getSampleReport(slug: string): SampleReport | null {
  return REPORTS.find((item) => item.slug === slug) ?? null;
}
