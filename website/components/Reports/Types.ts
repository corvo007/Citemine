export type ReportSlug = "oral-protac" | "cuproptosis";

export interface PaperReference {
  kind: "paper";
  refNum: number;
  title: string;
  authors: string;
  year: number | null;
  journal: string;
  quartile: string | null;
  doi: string | null;
  pmid: string | null;
  pageNumber: number | null;
  excerpt: string;
}

export interface ClinicalTrialReference {
  kind: "clinical_trial";
  refNum: number;
  nctId: string;
  title: string;
  phase: string | null;
  status: string | null;
  hasResults: boolean;
  enrollment: number | null;
  sponsor: string | null;
  conditions: string[];
  interventions: string[];
  summary: string;
  url: string;
}

export interface FdaLabelReference {
  kind: "fda_label";
  refNum: number;
  brandName: string;
  genericName: string;
  applicationNumber: string;
  effectiveDate: string;
  manufacturer: string;
  summary: string;
  url: string;
}

export type ReportReference = PaperReference | ClinicalTrialReference | FdaLabelReference;

export type ResearchNoteRole = "coordinator" | "researcher" | "evaluator" | "reviewer";

export interface SampleResearchNote {
  id: string;
  role: ResearchNoteRole;
  round: number | null;
  title: string;
  charCount: number;
  bodyMarkdown: string;
  /** Present only where the note was written in Chinese; elsewhere the note is already in English. */
  bodyMarkdownEn?: string;
}

export type ReviewIssueImpact = "critical" | "major" | "minor";
export type ReviewIssueStatus = "revised" | "accepted" | "deferred" | "rejected" | "advisory";

export interface SampleReviewIssue {
  id: string;
  impact: ReviewIssueImpact;
  section: string;
  sectionEn?: string;
  paragraphAnchor?: string | null;
  paragraphAnchorEn?: string | null;
  problem: string;
  problemEn?: string;
  status: ReviewIssueStatus;
  rationale: string;
  rationaleEn?: string;
}

export interface SampleReport {
  slug: ReportSlug;
  titleZh: string;
  titleEn: string;
  fieldZh: string;
  fieldEn: string;
  metricsZh: string;
  metricsEn: string;
  stats: {
    sections: number;
    citations: number;
    tables: number;
    diagrams: number;
    durationMin: number;
    costUsd: string;
  };
  bodyMarkdown: string;
  bodyMarkdownEn: string;
  references: ReportReference[];
  researchNotes?: SampleResearchNote[];
  reviewIssues?: SampleReviewIssue[];
}
