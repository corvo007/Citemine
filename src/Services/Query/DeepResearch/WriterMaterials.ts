/** Run facts the DR writer and reviewer are given as prompt material: structure map, source activity, evaluator plan. */

import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import type { DrEvidenceItem, PersistedWriterOutline, UnverifiedClaim, WriterHandoff } from "@/Types/DeepResearch";
import { formatSourceActivity } from "@/Services/Query/DeepResearch/SourceActivity";
import type { WrittenSection } from "@/Lib/Report/SectionProse";
import { hasMainConclusionSourceGap } from "@/Lib/Report/SourceClaims";

export type SectionPosition = "opening" | "body" | "closing";

export function formatOutlineMap(sections: WrittenSection[], outline?: PersistedWriterOutline): string {
  const headerLines =
    outline != null && "thesis" in outline
      ? [
          `Thesis: ${outline.thesis}`,
          `Comparison axis: ${outline.axis}`,
          `Order rationale: ${outline.orderRationale}`,
          ``,
        ]
      : [];

  const sectionLines = sections.map((section, index) => {
    const position = index === 0 ? "opening" : index === sections.length - 1 ? "closing (terminal synthesis)" : "body";
    const planned = outline?.sections[index];
    const plannedTable = planned?.table != null ? ` | planned table: ${planned.table}` : "";
    const plannedFigure = planned?.figure != null ? ` | planned figure: ${planned.figure.type}` : "";
    const subs =
      planned?.subsections != null && planned.subsections.length > 0
        ? `\n  Subsections: ${planned.subsections
            .map(
              (sub) =>
                `${sub.title}${sub.table != null ? ` [Table: ${sub.table}]` : ""}${sub.figure != null ? ` [Figure: ${sub.figure.type}]` : ""}`,
            )
            .join("; ")}`
        : "";
    return `${index + 1}. ${section.title} [${position}]${plannedTable}${plannedFigure}${subs}`;
  });
  return [...headerLines, ...sectionLines].join("\n");
}

export function buildPositionalTaskInstructions(
  position: SectionPosition,
  unresolvedSourceClaims?: ReadonlyArray<Pick<UnverifiedClaim, "materiality">>,
): string[] {
  switch (position) {
    case "opening":
      return [
        `Opening chapter onboarding (adaptive to question shape): step at most one ring up to the parent problem (what real-world condition, task, or phenomenon is at stake and why it is hard); keep exact experimental decimals, plus-minus bounds, and confidence intervals for body chapters, while writing any high-level framing figures naturally in standard Arabic numerals (e.g. ~75%, 550-1600 Da, ~2.5-fold).`,
        `Adapt the narrative arc to the subject and evidence: (a) when the topic is an evolving concept, technology, or hypothesis supported by evidence, walk smoothly from what the field looked like before and what remained unsolved, to the focal emergence AND its inherent limitations in the same paragraph, to key subsequent improvements, and finally to current state and this review's roadmap along the comparison axis; (b) when the question is a static intervention comparison or a first-principles methodological dispute, cut straight to the governing tension, competing positions, and the review's roadmap without fabricating an origin story.`,
        `Keep terminology accessible for an intelligent adjacent-field researcher (introduce necessary terms plainly without spoiling body analyses), and do NOT add ### subheadings.`,
      ];
    case "body":
      return [
        `Advance the report's thesis along its comparison axis: prioritize deep reading of the pinned anchorPaperIds with read_paper or search_library, trace each mechanism's causal chain step by step (problem -> design or causal idea -> concrete failure scenario -> governing trade-off), place related family members in comparison tables or grouped citations rather than clause-by-clause listing, and keep measurement or assay caveats subordinate to the substantive argument unless the question is explicitly methodological.`,
      ];
    case "closing": {
      const hasMainConclusionGap = hasMainConclusionSourceGap(unresolvedSourceClaims);
      return [
        `Closing synthesis chapter: zoom out along the comparison axis to weigh the 2 to 3 cross-cutting trade-offs, governing constraints, or evidence disagreements across the body chapters without replaying detailed study datasets or introducing leftover narrow single-study calculations.`,
        `Close the second half adaptively according to the question's shape: either specific future research directions anchored with [E#] to concrete empirical bottlenecks established in the body (stating conditionally what decisive experiment, comparator, or characterization would resolve them without attaching fake [E#] tags to untested future outcomes), OR clinical/engineering selection boundaries grounded in the evidence, OR testable experimental designs. Close the final paragraph by answering the user's question directly, with NO separate Conclusion heading and NO ### subheadings.`,
        hasMainConclusionGap
          ? `In 1 to 2 sentences within your synthesis, weigh how the main-conclusion unresolved evidence gaps change confidence in the headline conclusions without listing unavailable sources or repeating section-only local caveats.`
          : `Keep evidence calibration concise and organic to your synthesis, and do not dump section-only local source caveats into this closing chapter.`,
        `Refer back to earlier findings concisely and qualitatively rather than repeating full sample-size, estimate, and confidence-interval blocks already covered in a body section.`,
      ];
    }
  }
}

/** Code-recorded source activity, so process claims never rest on a model's memory of earlier steps. */
export function formatRunSourceActivity(
  question: string,
  ctx: ToolContext,
  citedText: string,
  options?: { audience?: "audit" | "reader" },
): string {
  return formatSourceActivity(
    question,
    ctx.domainEvidenceStore.activity.list(),
    ctx.evidenceRegistry ?? new Map<string, DrEvidenceItem>(),
    citedText,
    ctx.domainEvidenceStore.activity.listPaperSearches(),
    options,
  );
}

export function sourceActivitySection(heading: string, activity: string, consequence: string): string[] {
  if (activity.length === 0) return [];
  return [
    heading,
    activity,
    `Statements about which sources were searched, read, unavailable, or cited must match this record. ${consequence}`,
    ``,
  ];
}

export function formatEvaluatorEvidencePlan(handoff: WriterHandoff): string {
  const lines: string[] = [];
  for (const item of handoff.verifiedClaims ?? []) {
    lines.push(`- VERIFIED: ${item.claim} | preferred paperIds: ${item.corroboratingPaperIds.join(", ") || "none"}`);
  }
  for (const item of handoff.conflicts ?? []) {
    lines.push(`- CONFLICT TO RECONCILE: ${item.claim} | papers: ${item.papers.join(", ") || "none"}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(No structured claim assignments were returned.)";
}
