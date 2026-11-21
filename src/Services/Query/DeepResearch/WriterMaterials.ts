/* eslint-disable @typescript-eslint/no-non-null-assertion */
/** Run facts the DR writer and reviewer are given as prompt material: section roles, source activity, evaluator plan. */

import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import type { DrEvidenceItem, OutlineSection, UnverifiedClaim, WriterHandoff } from "@/Types/DeepResearch";
import { formatSourceActivity } from "@/Services/Query/DeepResearch/SourceActivity";
import type { WrittenSection } from "@/Lib/Report/SectionProse";
import { hasMainConclusionSourceGap } from "@/Lib/Report/SourceClaims";

export function formatSectionRoleMap(sections: WrittenSection[], outlineSections?: OutlineSection[]): string {
  return sections
    .map((section, index) => {
      const role = section.role ?? (index === sections.length - 1 ? "discussion" : "analysis");
      const terminal = role === "discussion" ? " (terminal synthesis)" : "";
      const plannedTable =
        outlineSections?.[index]?.table != null ? ` | planned table: ${outlineSections[index]!.table}` : "";
      const plannedBox = outlineSections?.[index]?.box != null ? ` | planned box: ${outlineSections[index]!.box}` : "";
      const teaches = outlineSections?.[index]?.teaches ?? [];
      const plannedTeaching = teaches.length > 0 ? ` | planned teaching questions: ${teaches.join(" / ")}` : "";
      return `${index + 1}. ${section.title}: role=${role}${terminal}${plannedTable}${plannedBox}${plannedTeaching}`;
    })
    .join("\n");
}

export function buildRoleTaskInstructions(
  inferredRole: OutlineSection["role"],
  unresolvedSourceClaims?: ReadonlyArray<Pick<UnverifiedClaim, "materiality">>,
): string[] {
  switch (inferredRole) {
    case "introduction":
      return [
        `Follow a four-step easy-to-deep onboarding funnel so an intelligent reader from an adjacent field can learn the subject from the ground up: (1) open Paragraph 1 at the ground level, before the focal technology is named, by explaining what the real-world problem, condition, phenomenon, or task is and what about it makes it hard, then what the established approaches are and what they leave unsolved (use plain common knowledge of the field for the opening one or two orientation sentences when the retrieved passages start from narrow specialist detail), (2) in Paragraph 2, say what the focal technology, method, or phenomenon is and explain its basic working principle in plain, intuitive language before any technical critique, (3) in Paragraph 3, explain why that working principle makes this review's focal topic the decisive bottleneck and anchor that tension in a concrete, citable qualitative or order-of-magnitude fact, leaving exact decimals, plus-minus bounds, and confidence intervals to the body sections, and (4) close with one or two sentences on what the review covers and in what order.`,
        `Keep the Introduction in plain words throughout. Describe existing approaches by the kind of fix each one is and what it leaves unsolved (for example "raising the dose improves the response and narrows the safety margin at the same rate", or "a thicker coating delays the failure without preventing it"). Their names, acronyms, formulas, and scaling notation belong to the Foundations or analysis section that explains them, so name at most the one or two the reader needs in order to follow the review's question, and introduce each technical term the Introduction does use with one sentence saying what it is.`,
      ];
    case "foundation":
      return [
        `Build an intuitive, newcomer-accessible mental model of the core working principles, functional mechanisms, and qualitative design requirements that govern the field. Explain how the system works from easy to deep rather than turning Foundations into a dense metrology or metric-calibration catalogue (if competing threshold or metric conventions need listing, offload them to the callout box).`,
        `Begin with what the question takes for granted. Work out the two to four concepts a reader from an adjacent field needs before the first technical claim (the basic operation, the quantities being traded against each other, the stages of the process), and give each its own paragraph with one concrete example before any later paragraph relies on it. Textbook-level common knowledge of the field needs no citation in these paragraphs.`,
      ];
    case "analysis":
      return [
        `Follow an easy-to-deep progression within this section: first explain in plain causal language what each class, approach, or mechanism is, what design idea it relies on, and what concrete limitation of earlier approaches it was built to solve, then evaluate the primary evidence, trade-offs, and failure modes. Keep measurement, metric, or assay caveats subordinate to the substantive mechanism rather than making metrology the main story.`,
      ];
    case "application":
      return [
        `The internal application role covers deployed practice, current protocol selection, engineering implementation constraints, or concrete experimental/methodological design grounded in existing evidence, not mandatory clinical translation. Leave open research bottlenecks and future directions for the terminal Discussion.`,
      ];
    case "discussion": {
      const hasMainConclusionGap = hasMainConclusionSourceGap(unresolvedSourceClaims);
      return [
        `This is the single terminal Discussion and outlook section. Perform two connected jobs: first, zoom out to synthesize the 2 to 3 cross-cutting trade-offs, governing constraints, or evidence adjudications that unite the body sections (without a section-by-section replay of study numbers), and second, derive specific future research, engineering, or methodological directions from the concrete bottlenecks and measurement blind spots established in the body.`,
        `For each future direction, cite with [E#] the specific empirical bottleneck, discrepancy, noise floor, or nascent enabling tool from the body that motivates it, then state conditionally what discriminating experiment, head-to-head comparator, characterization method, architectural change, or evaluation standard would resolve it and what practical trade-off it faces (do not attach fake [E#] tags to untested future outcomes). Close the final paragraph by answering the user's question directly, and do not add a separate Conclusion heading.`,
        hasMainConclusionGap
          ? `In 1 to 2 sentences within your synthesis, weigh how the main-conclusion unresolved evidence gaps change confidence in the headline conclusions without listing unavailable sources or repeating section-only local caveats.`
          : `Keep evidence calibration concise and organic to your synthesis, and do not dump section-only local source caveats into the terminal Discussion.`,
        `Use qualitative callbacks to earlier evidence. Do not replay a complete n/N + estimate + uncertainty endpoint tuple already owned by a body section, and do not introduce leftover narrow single-study calculations that belong in a body section.`,
      ];
    }
    default:
      return [];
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
    lines.push(`- CONFLICT TO ADJUDICATE: ${item.claim} | papers: ${item.papers.join(", ") || "none"}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(No structured claim assignments were returned.)";
}
