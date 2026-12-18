/* eslint-disable @typescript-eslint/no-non-null-assertion */
/** Shared helpers for section, lead, and subsection writers: shared prefix cache block, unit extraction, coverage. */

import type { SearchLibraryPolicy } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import type {
  DrEvidenceItem,
  PersistedOutlineSection,
  PersistedWriterOutline,
  WriterHandoff,
} from "@/Types/DeepResearch";
import type { SectionEvidenceCoverage } from "@/Types/DrCheckpoints";
import type { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { canonicalCitationRegex, extractCanonicalCitationIds } from "@/Lib/Report/CitationRepair";
import type { WrittenSection } from "@/Lib/Report/SectionProse";
import { WriterCitationInvariantError } from "@/Lib/Report/CitationMapping";
import { extractHandoffFromText, stripHandoffFromText } from "@/Lib/Report/WriterHandoff";
import { formatUnresolvedSourceClaims } from "@/Lib/Report/SourceClaims";
import { formatEvaluatorEvidencePlan } from "@/Services/Query/DeepResearch/WriterMaterials";
import type { DomainSourceScope } from "@/Services/Query/DeepResearch/SourceActivity";
import { NON_ENGLISH_TERMINOLOGY_RULE } from "@/Services/Query/LanguageStyleRules";

export interface SectionWriteResult {
  text: string;
  handoffNote: string;
  readerHandoff: string;
  evidenceCoverage: SectionEvidenceCoverage;
}

export function formatTableTaskInstruction(plannedTable?: string): string {
  return plannedTable != null
    ? `Table: this unit carries a planned Markdown table (${plannedTable}). Place a standalone bold caption line (**表 1. ...** or **Table 1. ...**) immediately above it, keep exact decimals/intervals/sample sizes inside the table (<= 7 text columns) without replaying cell numbers in prose, and never write literal table numbers (表 1 / Table 1) in prose.`
    : `Table: none is pre-assigned, though you may include a Markdown table (with a standalone bold caption line above it, no literal table numbers in prose, and no table-cell decimal replay) if 3+ sources compare directly on shared dimensions.`;
}

/** Writer and revision searches read wide: at least ten chunks from ten papers, so a claim that several
 *  studies support can cite them all. */
export const WRITER_SEARCH_LIBRARY_POLICY: SearchLibraryPolicy = { minTopK: 10, maxChunksPerPaper: 1 };

export const WRITER_EVIDENCE_TOOLS = [
  "get_database_record",
  "search_library",
  "read_paper",
  "get_trial_details",
  "get_drug_label",
  "get_drug_safety",
  "batch_execute",
] as const;

function formatDomainEvidenceIndex(domainEvidence: NonNullable<WriterHandoff["domainEvidence"]>): string | null {
  if (domainEvidence.length === 0) return null;
  return domainEvidence
    .map((item) => {
      switch (item.kind) {
        case "database_record":
          return `- [${item.source}] ${item.id}: ${item.title} | ${item.coverage}. Read with get_database_record(${JSON.stringify({ source: item.source, id: item.id, dataCursor: item.dataCursor })}).`;
        case "clinical_trial": {
          const linked = (item.linkedPublications ?? [])
            .slice(0, 8)
            .map((publication) => {
              const id =
                publication.doi != null
                  ? `DOI ${publication.doi}`
                  : publication.pmid != null
                    ? `PMID ${publication.pmid}`
                    : publication.citation.slice(0, 160);
              return `${publication.type ?? "linked"}: ${id}`;
            })
            .join(", ");
          return `- [ClinicalTrials.gov] ${item.nctId}${item.acronym != null ? ` (${item.acronym})` : ""}: ${item.title} | ${item.phase ?? "phase n/a"} | ${item.status ?? "status n/a"} | ${item.hasResults ? "results posted" : "no posted results"} | ${item.linkedPublicationCount} linked publication(s)${linked.length > 0 ? ` | ${linked}` : ""}`;
        }
        case "fda_label":
          return `- [FDA SPL] SPL set ${item.setId}: ${item.brandNames.join("/") || item.genericNames.join("/") || "unnamed"} | generic ${item.genericNames.join("/") || "n/a"} | product type ${item.productTypes.join("/") || "n/a"} | application ${item.applicationNumbers.join("/") || "n/a"} | route ${item.routes.join("/") || "n/a"} | effective ${item.effectiveTime ?? "n/a"}`;
        case "fda_safety":
          return `- [FAERS signal] ${item.drugName} (${item.queryScope}) | dates ${item.dateRange.startDate ?? "earliest"} to ${item.dateRange.endDate ?? "latest"} | top terms ${item.topReactionTerms.join(", ") || "none"} | dataset updated ${item.datasetLastUpdated ?? "n/a"}`;
      }
    })
    .join("\n");
}

function formatOutlineSummary(outline: PersistedWriterOutline): string {
  const header =
    "thesis" in outline
      ? [
          `Governing thesis: ${outline.thesis}`,
          `Comparison axis: ${outline.axis}`,
          `Order rationale: ${outline.orderRationale}`,
        ]
      : [];
  const rows = outline.sections.map((s, i) => {
    const subs =
      s.subsections != null && s.subsections.length > 0
        ? `\n  Subsections: ${s.subsections
            .map(
              (sub, j) =>
                `${i + 1}.${j + 1} ${sub.title}: ${sub.direction}${sub.table != null ? ` [Table: ${sub.table}]` : ""}${sub.figure != null ? ` [Figure: ${sub.figure.type}]` : ""}`,
            )
            .join(" | ")}`
        : "";
    return `${i + 1}. ${s.title}: ${s.direction}${s.table != null ? ` [Table: ${s.table}]` : ""}${s.figure != null ? ` [Figure: ${s.figure.type}]` : ""}${subs}`;
  });
  return [...header, ...rows].join("\n");
}

export function buildSharedSectionPrefix(
  question: string,
  handoff: WriterHandoff,
  outline: PersistedWriterOutline,
  previousSections: WrittenSection[],
  domainSources: DomainSourceScope,
): string {
  const domainEvidence = handoff.domainEvidence ?? [];
  const domainEvidenceText = formatDomainEvidenceIndex(domainEvidence);
  const keyPaperText =
    handoff.keyPaperIds != null && handoff.keyPaperIds.length > 0
      ? handoff.keyPaperIds.join(", ")
      : "(No key paper IDs were selected by the Evaluator.)";
  const unresolvedSourceClaims = formatUnresolvedSourceClaims(handoff);
  const evaluatorEvidencePlan = formatEvaluatorEvidencePlan(handoff);
  const previousSectionText =
    previousSections.length > 0
      ? previousSections.map((s) => s.text.replace(canonicalCitationRegex(), "")).join("\n\n")
      : "(This is the first section)";

  return [
    `# Research Question`,
    question,
    ``,
    `# Research Context`,
    `Library: ${handoff.corpusOverview.totalPapers} papers available.`,
    `Evaluator-selected key paper IDs: ${keyPaperText}`,
    `Evaluator claim-to-paper plan (use this map to locate which papers address each claim and conflict):`,
    evaluatorEvidencePlan,
    ...(domainEvidenceText != null ? [`Domain evidence snapshots reviewed in this run:`, domainEvidenceText] : []),
    `Unresolved source limitations:`,
    unresolvedSourceClaims,
    ``,
    `# Reminder`,
    `Choose the design that can answer each claim and the most direct cite-ready source of that design. Do not generalize single-context evidence beyond the tested system without naming the missing bridge.`,
    ...(domainEvidence.length > 0
      ? [
          domainSources.clinicalRegulatory
            ? `Re-read a record listed above with its own tool (get_trial_details, get_drug_label with the exact setId, get_drug_safety with the same scope and dates, get_database_record) instead of searching again.`
            : `Re-read a database record listed above with get_database_record instead of searching again.`,
        ]
      : domainSources.clinicalRegulatory
        ? [
            `If a claim requires an explicitly named registry, regulator, or database record, retrieve it with its own tool before citing.`,
          ]
        : domainSources.scientificDatabase
          ? [
              `If a claim requires an explicitly named scientific database record, retrieve it with get_database_record before citing.`,
            ]
          : []),
    `If an unresolved limitation affects a conclusion in this section, qualify that conclusion inline as a fact about the evidence. Never list unavailable sources in the prose: record them under UNAVAILABLE: in your trailing handoff note.`,
    `Cite using the short [E#] tags shown at the start of each cite-ready evidence result. Write in the SAME language as the research question. ${NON_ENGLISH_TERMINOLOGY_RULE}`,
    ``,
    `# Report Outline`,
    formatOutlineSummary(outline),
    ``,
    `# Previously Written Sections`,
    previousSectionText,
  ].join("\n");
}

export function formatLengthGuide(question: string, targetWords: number): string {
  if (/[\u3400-\u9fff]/u.test(question)) {
    const chars = Math.round(targetWords * 1.6);
    return `Target prose length: roughly ${chars} Chinese characters (minimum ${Math.round(targetWords * 1.2)}, excluding tables and Mermaid blocks; spend depth unevenly on the core arguments).`;
  }
  return `Target prose length: roughly ${targetWords} words (excluding tables and Mermaid blocks; spend depth unevenly on the core arguments).`;
}

export function extractMatchedUnitFromMessages(
  messages: Array<{ role: string; content: unknown; toolCalls?: unknown }>,
  firstEvidenceIdx: number,
  validator: (content: string) => { text: string | null; issue: string | null },
  unitLabel: string,
  minChars: number,
  /** The agent loop's proseError: a prose call that failed is the reason, not a check that never ran. */
  proseError?: string,
  /** Stitched prose returned by `AgentLoopResult.proseResponse?.text`. Authoritative when present so
   *  continuation-joined sections are never replaced by a trailing continuation fragment from `messages`. */
  proseText?: string,
): { proseText: string; handoffNote: string } {
  const rejectionReasons: string[] = [];
  const tryCandidate = (content: string): { proseText: string; handoffNote: string } | null => {
    const validation = validator(content);
    if (validation.text == null) {
      if (validation.issue != null) rejectionReasons.push(validation.issue);
      return null;
    }
    if (validation.text.length < minChars) {
      rejectionReasons.push(`validated prose is only ${validation.text.length} characters`);
      return null;
    }
    return {
      proseText: stripHandoffFromText(validation.text),
      handoffNote: extractHandoffFromText(content),
    };
  };

  if (proseText != null) {
    const matched = tryCandidate(proseText);
    if (matched != null) return matched;
  } else if (proseError == null) {
    for (let i = messages.length - 1; i > firstEvidenceIdx; i--) {
      const msg = messages[i];
      if (msg?.role !== "assistant" || typeof msg.content !== "string" || msg.toolCalls != null) continue;
      const matched = tryCandidate(msg.content);
      if (matched != null) return matched;
    }
  }
  const details = [
    ...(proseError != null ? [`the last prose call failed: ${proseError}`] : []),
    ...new Set(rejectionReasons),
  ]
    .slice(0, 4)
    .join("; ");
  throw new WriterCitationInvariantError(
    `${unitLabel} produced no valid post-evidence prose${details.length > 0 ? `: ${details}` : ""}`,
  );
}

export function computeEvidenceCoverage(
  text: string,
  shortTags: ShortTagRegistry,
  evidenceRegistry: Map<string, DrEvidenceItem>,
): SectionEvidenceCoverage {
  const paperOf = (canonicalId: string): { paperId: string; title: string } | null => {
    const item = evidenceRegistry.get(canonicalId);
    return item?.kind === "paper_chunk" ? { paperId: item.result.paperId, title: item.result.paperTitle } : null;
  };
  const shown = new Map<string, { paperId: string; title: string }>();
  for (const canonicalId of shortTags.toCanonicalMap().values()) {
    const paper = paperOf(canonicalId);
    if (paper != null) shown.set(paper.paperId, paper);
  }
  const citedPaperIds = [...new Set(extractCanonicalCitationIds(text).flatMap((id) => paperOf(id)?.paperId ?? []))];
  return { shown: [...shown.values()], citedPaperIds };
}

export function mergeEvidenceCoverage(items: readonly SectionEvidenceCoverage[]): SectionEvidenceCoverage {
  const shown = new Map<string, { paperId: string; title: string }>();
  const cited = new Set<string>();
  for (const item of items) {
    for (const paper of item.shown) shown.set(paper.paperId, paper);
    for (const id of item.citedPaperIds) cited.add(id);
  }
  return { shown: [...shown.values()], citedPaperIds: [...cited] };
}

export function countAllPlannedFiguresBefore(
  sections: readonly PersistedOutlineSection[],
  sectionIndex: number,
  subIndex?: number,
): number {
  let ordinal = 0;
  for (let i = 0; i <= sectionIndex && i < sections.length; i++) {
    const s = sections[i]!;
    if (i < sectionIndex) {
      if (s.subsections != null && s.subsections.length > 0) {
        for (const sub of s.subsections) if (sub.figure != null) ordinal++;
      } else if (s.figure != null) {
        ordinal++;
      }
      continue;
    }
    if (subIndex != null && s.subsections != null) {
      for (let j = 0; j <= subIndex && j < s.subsections.length; j++) {
        if (s.subsections[j]?.figure != null) ordinal++;
      }
    } else if (s.figure != null) {
      ordinal++;
    }
  }
  return ordinal;
}
